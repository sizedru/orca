import { open } from 'node:fs/promises'
import { join } from 'node:path'
import { isMuseContributorModel } from './muse-contributor-models'
import { SESSION_LOG, collectSubagentLogs, findMuseSessionDir } from './muse-session-paths'

export { resolveMuseAcpSessionsDir } from './muse-session-paths'

const READ_CHUNK_BYTES = 64 * 1024

const LINE_MARKERS = [
  'model_completed',
  'runtime.session.metadata',
  'run.model.configured',
  'runtime.model_reconfigure.completed',
  '"children"'
] as const

export type MuseTurnModelTokens = {
  inputTokens: number
  outputTokens: number
  cachedReadTokens: number
  cachedWriteTokens: number
  reasoningTokens?: number
}

type JsonRecord = Record<string, unknown>

type MuseLogFileCursor = {
  offset: number
  lastSequence: number
  currentModel: string | null
}

function asRecord(value: unknown): JsonRecord | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as JsonRecord)
    : null
}

function nonEmptyString(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null
  }
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : null
}

function nonNegativeInt(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0
}

function unwrapMuseRecords(line: JsonRecord): JsonRecord[] {
  if (!Array.isArray(line.children)) {
    return [line]
  }
  const out: JsonRecord[] = []
  for (const child of line.children) {
    const raw = asRecord(child)?.record_json
    try {
      const parsed = asRecord(typeof raw === 'string' ? JSON.parse(raw) : raw)
      if (parsed) {
        out.push(parsed)
      }
    } catch {
      // Ignore malformed child frame.
    }
  }
  return out
}

export class MuseSessionUsageTailer {
  private readonly cursors = new Map<string, MuseLogFileCursor>()
  private readonly sessionDirs = new Map<string, string>()
  private readonly contributorBaseModel: string | null

  constructor(
    private readonly sessionsDir: string,
    private readonly launchedContributorModel?: string
  ) {
    this.contributorBaseModel =
      launchedContributorModel && isMuseContributorModel(launchedContributorModel)
        ? launchedContributorModel.replace(/-contributor$/i, '')
        : null
  }

  /** Advances cursors past all existing records so loaded/resumed sessions never re-bill history. */
  async seedExisting(sessionId: string): Promise<void> {
    await this.drainSession(sessionId, true)
  }

  /** Reads newly appended `model_completed` records for `sessionId` (and its subagents). */
  async readTurnModelUsage(
    sessionId: string,
    fallbackModel?: string | null
  ): Promise<Record<string, MuseTurnModelTokens>> {
    return this.drainSession(sessionId, false, fallbackModel)
  }

  private async resolveSessionDir(sessionId: string): Promise<string | null> {
    const cached = this.sessionDirs.get(sessionId)
    if (cached) {
      return cached
    }
    const dir = await findMuseSessionDir(this.sessionsDir, sessionId)
    if (dir) {
      this.sessionDirs.set(sessionId, dir)
    }
    return dir
  }

  private async drainSession(
    sessionId: string,
    discardTokens: boolean,
    fallbackModel?: string | null
  ): Promise<Record<string, MuseTurnModelTokens>> {
    const sessionDir = await this.resolveSessionDir(sessionId)
    if (!sessionDir) {
      return {}
    }
    const logFiles = [join(sessionDir, SESSION_LOG)]
    await collectSubagentLogs(sessionDir, 1, logFiles)

    const modelUsage: Record<string, MuseTurnModelTokens> = {}
    for (const filePath of logFiles) {
      await this.drainFile(filePath, discardTokens, fallbackModel, modelUsage)
    }
    return modelUsage
  }

  private async drainFile(
    filePath: string,
    discardTokens: boolean,
    fallbackModel: string | null | undefined,
    out: Record<string, MuseTurnModelTokens>
  ): Promise<void> {
    let cursor = this.cursors.get(filePath)
    if (!cursor) {
      cursor = { offset: 0, lastSequence: -1, currentModel: null }
      this.cursors.set(filePath, cursor)
    }
    let handle: Awaited<ReturnType<typeof open>> | null = null
    try {
      handle = await open(filePath, 'r')
      const info = await handle.stat()
      if (info.size < cursor.offset) {
        cursor.offset = 0
      }
      if (info.size === cursor.offset) {
        return
      }
      const buffer = Buffer.allocUnsafe(Math.min(READ_CHUNK_BYTES, info.size - cursor.offset))
      let readPos = cursor.offset
      let pending: Buffer[] = []
      while (true) {
        const { bytesRead } = await handle.read(buffer, 0, buffer.length, readPos)
        if (bytesRead <= 0) {
          break
        }
        readPos += bytesRead
        const slice = Buffer.from(buffer.subarray(0, bytesRead))
        const lastNewline = slice.lastIndexOf(0x0a)
        if (lastNewline === -1) {
          pending.push(slice)
          continue
        }
        const completeHead = slice.subarray(0, lastNewline + 1)
        const combined =
          pending.length > 0 ? Buffer.concat([...pending, completeHead]) : completeHead
        const tail = slice.subarray(lastNewline + 1)
        pending = tail.length > 0 ? [tail] : []
        cursor.offset = readPos - tail.length
        for (const rawLine of combined.toString('utf8').split('\n')) {
          const line = rawLine.trim()
          if (line) {
            this.consumeLine(line, cursor, discardTokens, fallbackModel, out)
          }
        }
      }
    } catch {
      // Missing or concurrently rotated log leaves existing turn completion intact.
    } finally {
      await handle?.close().catch(() => undefined)
    }
  }

  private consumeLine(
    line: string,
    cursor: MuseLogFileCursor,
    discardTokens: boolean,
    fallbackModel: string | null | undefined,
    out: Record<string, MuseTurnModelTokens>
  ): void {
    if (!LINE_MARKERS.some((marker) => line.includes(marker))) {
      return
    }
    let parsed: JsonRecord | null
    try {
      parsed = asRecord(JSON.parse(line))
    } catch {
      return
    }
    if (!parsed) {
      return
    }
    for (const entry of unwrapMuseRecords(parsed)) {
      this.applyModelContext(entry, cursor)
      if (entry.payload_type !== 'runtime.session') {
        continue
      }
      const event = asRecord(asRecord(entry.payload)?.event)
      if (event?.kind !== 'model_completed') {
        continue
      }
      const seq =
        typeof entry.sequence === 'number' && Number.isFinite(entry.sequence)
          ? entry.sequence
          : null
      if (seq !== null) {
        if (seq <= cursor.lastSequence) {
          continue
        }
        cursor.lastSequence = seq
      }
      if (discardTokens) {
        continue
      }
      const usage = asRecord(event.usage)
      if (!usage) {
        continue
      }
      const inputTokens = nonNegativeInt(usage.input_tokens)
      const outputTokens = nonNegativeInt(usage.output_tokens)
      const cacheRead = Math.min(
        nonNegativeInt(usage.cache_read_tokens) || nonNegativeInt(usage.cached_tokens),
        inputTokens
      )
      const cacheWrite = Math.min(
        nonNegativeInt(usage.cache_write_tokens),
        Math.max(0, inputTokens - cacheRead)
      )
      // Muse's `input_tokens` includes cache reads and writes.
      const freshInput = Math.max(0, inputTokens - cacheRead - cacheWrite)
      const reasoning = Math.min(nonNegativeInt(usage.reasoning_tokens), outputTokens)
      if (freshInput + outputTokens + cacheRead + cacheWrite === 0) {
        continue
      }
      const model = this.normalizeModel(
        nonEmptyString(event.model) ?? cursor.currentModel ?? fallbackModel ?? 'muse'
      )
      const existing = out[model] ?? {
        inputTokens: 0,
        outputTokens: 0,
        cachedReadTokens: 0,
        cachedWriteTokens: 0
      }
      const nextReasoning = (existing.reasoningTokens ?? 0) + reasoning
      out[model] = {
        inputTokens: existing.inputTokens + freshInput,
        outputTokens: existing.outputTokens + outputTokens,
        cachedReadTokens: existing.cachedReadTokens + cacheRead,
        cachedWriteTokens: existing.cachedWriteTokens + cacheWrite,
        ...(nextReasoning > 0 ? { reasoningTokens: nextReasoning } : {})
      }
    }
  }

  private applyModelContext(entry: JsonRecord, cursor: MuseLogFileCursor): void {
    const inner = asRecord(asRecord(entry.payload)?.record)
    if (!inner) {
      return
    }
    switch (entry.payload_type) {
      case 'runtime.session.metadata':
        cursor.currentModel ??= nonEmptyString(inner.model_id)
        break
      case 'run.model.configured':
        cursor.currentModel = nonEmptyString(inner.model_id) ?? cursor.currentModel
        break
      case 'runtime.model_reconfigure.completed':
        cursor.currentModel =
          nonEmptyString(asRecord(inner.effective)?.model_id) ?? cursor.currentModel
        break
      default:
        break
    }
  }

  private normalizeModel(model: string): string {
    if (
      this.launchedContributorModel &&
      this.contributorBaseModel &&
      model === this.contributorBaseModel
    ) {
      return this.launchedContributorModel
    }
    return model
  }
}
