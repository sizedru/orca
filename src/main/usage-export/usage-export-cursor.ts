import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { durableWriteTempPath, writeFileDurable } from '../filesystem/durable-file-write'
import { isUsageRecord } from '../usage-pricing/token-usage-normalizer'

const CURSOR_FILE = 'usage-export-cursor.json'

export type UsageExportSessionCursor = { epoch: string; sequence: number }

export type UsageExportCursor = {
  version: 1
  sessions: Record<string, UsageExportSessionCursor>
}

export function usageExportCursorPath(stateDirectory: string): string {
  return join(stateDirectory, CURSOR_FILE)
}

export function readUsageExportCursor(stateDirectory: string): UsageExportCursor | null {
  const path = usageExportCursorPath(stateDirectory)
  if (!existsSync(path)) {
    return null
  }
  try {
    const parsed: unknown = JSON.parse(readFileSync(path, 'utf8'))
    if (!isUsageRecord(parsed) || !isUsageRecord(parsed.sessions)) {
      return null
    }
    const sessions: Record<string, UsageExportSessionCursor> = {}
    for (const [sessionId, entry] of Object.entries(parsed.sessions)) {
      if (isUsageRecord(entry) && typeof entry.epoch === 'string') {
        sessions[sessionId] = {
          epoch: entry.epoch,
          sequence: typeof entry.sequence === 'number' ? entry.sequence : 0
        }
      }
    }
    return { version: 1, sessions }
  } catch {
    return null
  }
}

export async function writeUsageExportCursor(
  stateDirectory: string,
  cursor: UsageExportCursor
): Promise<void> {
  const path = usageExportCursorPath(stateDirectory)
  await writeFileDurable(durableWriteTempPath(path), path, JSON.stringify(cursor))
}
