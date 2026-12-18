import { readdir, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'

const UUID_V7 = /^([0-9a-f]{8})-([0-9a-f]{4})-7[0-9a-f]{3}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const YEAR_DIR = /^\d{4}$/
const MONTH_OR_DAY_DIR = /^\d{2}$/
const DAY_MS = 24 * 60 * 60 * 1000
export const SESSION_LOG = 'session.jsonl'
const SUBAGENT_DIR = 'subagent'
const MAX_SUBAGENT_DEPTH = 4

function dayParts(date: Date, utc: boolean): [string, string, string] {
  const year = utc ? date.getUTCFullYear() : date.getFullYear()
  const month = (utc ? date.getUTCMonth() : date.getMonth()) + 1
  const day = utc ? date.getUTCDate() : date.getDate()
  return [String(year), String(month).padStart(2, '0'), String(day).padStart(2, '0')]
}

async function isRegularFile(filePath: string): Promise<boolean> {
  try {
    return (await stat(filePath)).isFile()
  } catch {
    return false
  }
}

async function listMatchingDirsDesc(dirPath: string, pattern?: RegExp): Promise<string[]> {
  try {
    const entries = await readdir(dirPath, { withFileTypes: true })
    return entries
      .filter((entry) => entry.isDirectory() && (!pattern || pattern.test(entry.name)))
      .map((entry) => entry.name)
      .sort((a, b) => b.localeCompare(a))
  } catch {
    return []
  }
}

export async function collectSubagentLogs(
  sessionDir: string,
  depth: number,
  logs: string[]
): Promise<void> {
  if (depth > MAX_SUBAGENT_DEPTH) {
    return
  }
  const subagentRoot = join(sessionDir, SUBAGENT_DIR)
  for (const childId of await listMatchingDirsDesc(subagentRoot)) {
    const childDir = join(subagentRoot, childId)
    const childLog = join(childDir, SESSION_LOG)
    if (await isRegularFile(childLog)) {
      logs.push(childLog)
    }
    await collectSubagentLogs(childDir, depth + 1, logs)
  }
}

export function resolveMuseAcpSessionsDir(
  env: Readonly<Record<string, string | undefined>>,
  homeOverride?: string
): string {
  const dataHome =
    env.XDG_DATA_HOME?.trim() ||
    join(
      env.HOME?.trim() || env.USERPROFILE?.trim() || homeOverride || homedir(),
      '.local',
      'share'
    )
  return join(dataHome, 'muse', 'sessions')
}

export async function findMuseSessionDir(
  sessionsDir: string,
  sessionId: string
): Promise<string | null> {
  const match = UUID_V7.exec(sessionId)
  if (match) {
    const startedAt = Number.parseInt(`${match[1]}${match[2]}`, 16)
    const candidates = new Set<string>()
    for (const offset of [0, -DAY_MS, DAY_MS]) {
      const date = new Date(startedAt + offset)
      for (const utc of [false, true]) {
        candidates.add(join(sessionsDir, ...dayParts(date, utc), sessionId))
      }
    }
    for (const dir of candidates) {
      if (await isRegularFile(join(dir, SESSION_LOG))) {
        return dir
      }
    }
  }
  for (const year of await listMatchingDirsDesc(sessionsDir, YEAR_DIR)) {
    const yearDir = join(sessionsDir, year)
    for (const month of await listMatchingDirsDesc(yearDir, MONTH_OR_DAY_DIR)) {
      const monthDir = join(yearDir, month)
      for (const day of await listMatchingDirsDesc(monthDir, MONTH_OR_DAY_DIR)) {
        const dir = join(monthDir, day, sessionId)
        if (await isRegularFile(join(dir, SESSION_LOG))) {
          return dir
        }
      }
    }
  }
  return null
}
