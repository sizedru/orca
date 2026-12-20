import { hostname } from 'node:os'
import {
  resolveOpenRouterPricingRate,
  whenModelsDevCatalogWarmed
} from '../usage-pricing/models-dev-catalog-service'
import {
  readUsageExportCursor,
  writeUsageExportCursor,
  type UsageExportCursor
} from './usage-export-cursor'
import { UsageExportReader } from './usage-export-reader'
import {
  buildUsageExportRow,
  usageExportTurnSettled,
  type UsageExportRow
} from './usage-export-row'
import { UsageExportSink } from './usage-export-sink'

const TICK_MS = 30_000
const MAX_BACKOFF_MS = 10 * 60_000
const INSERT_CHUNK = 500

type UsageExportLogger = {
  warn(message: string, fields: { scope: string; error?: unknown }): void
}

export type UsageExportDeps = {
  stateDirectory: string
  logger: UsageExportLogger
}

type RunningExport = {
  reader: UsageExportReader | null
  sink: UsageExportSink | null
  failures: number
  lastFailure: string | null
  timer: NodeJS.Timeout | null
}

let running: RunningExport | null = null

function resolveHostName(): string {
  return process.env.ORCA_USAGE_EXPORT_HOST?.trim() || hostname()
}

async function insertInChunks(sink: UsageExportSink, rows: readonly UsageExportRow[]) {
  for (let index = 0; index < rows.length; index += INSERT_CHUNK) {
    await sink.insert(rows.slice(index, index + INSERT_CHUNK))
  }
}

/** First pass only records where each chat stands, so history before the export began is never sent. */
async function exportOnce(
  state: RunningExport,
  deps: UsageExportDeps,
  host: string,
  sink: UsageExportSink
): Promise<void> {
  state.reader ??= new UsageExportReader(deps.stateDirectory)
  const chats = state.reader.listChats()
  const cursor = readUsageExportCursor(deps.stateDirectory)
  if (!cursor) {
    const sessions: UsageExportCursor['sessions'] = {}
    for (const chat of chats) {
      sessions[chat.sessionId] = { epoch: chat.epoch, sequence: chat.lastSequence }
    }
    await writeUsageExportCursor(deps.stateDirectory, { version: 1, sessions })
    return
  }
  await whenModelsDevCatalogWarmed()
  const now = Date.now()
  const next: UsageExportCursor = { version: 1, sessions: { ...cursor.sessions } }
  const rows: UsageExportRow[] = []
  for (const chat of chats) {
    const known = cursor.sessions[chat.sessionId]
    const from = known?.epoch === chat.epoch ? known.sequence : 0
    let advanced = from
    if (chat.lastSequence > from) {
      for (const source of state.reader.readTurnsAfter(chat, from)) {
        if (!usageExportTurnSettled(source, now)) {
          break
        }
        const row = buildUsageExportRow(source, host, resolveOpenRouterPricingRate)
        if (row) {
          rows.push(row)
        }
        advanced = source.sequence
      }
    }
    next.sessions[chat.sessionId] = { epoch: chat.epoch, sequence: advanced }
  }
  await insertInChunks(sink, rows)
  await writeUsageExportCursor(deps.stateDirectory, next)
}

function closeConnections(state: RunningExport): void {
  state.reader?.close()
  state.reader = null
  const sink = state.sink
  state.sink = null
  void sink?.close()
}

async function tick(state: RunningExport, deps: UsageExportDeps): Promise<void> {
  const url = process.env.ORCA_USAGE_EXPORT_URL?.trim()
  if (!url) {
    closeConnections(state)
    return
  }
  if (state.sink?.url !== url) {
    void state.sink?.close()
    state.sink = new UsageExportSink(url)
  }
  await exportOnce(state, deps, resolveHostName(), state.sink)
}

function schedule(state: RunningExport, deps: UsageExportDeps): void {
  const delay = Math.min(TICK_MS * 2 ** state.failures, MAX_BACKOFF_MS)
  state.timer = setTimeout(() => {
    void tick(state, deps)
      .then(() => {
        state.failures = 0
        state.lastFailure = null
      })
      .catch((error: unknown) => {
        state.failures += 1
        closeConnections(state)
        const message = error instanceof Error ? error.message : String(error)
        if (message !== state.lastFailure) {
          state.lastFailure = message
          deps.logger.warn('exporting usage to Postgres failed; retrying', {
            scope: 'usage-export',
            error
          })
        }
      })
      .finally(() => {
        if (running === state) {
          schedule(state, deps)
        }
      })
  }, delay)
  state.timer.unref()
}

export function startUsageExport(deps: UsageExportDeps): void {
  if (running) {
    return
  }
  running = { reader: null, sink: null, failures: 0, lastFailure: null, timer: null }
  schedule(running, deps)
}

export function stopUsageExport(): void {
  if (!running) {
    return
  }
  if (running.timer) {
    clearTimeout(running.timer)
  }
  closeConnections(running)
  running = null
}
