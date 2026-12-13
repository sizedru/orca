import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  ANTIGRAVITY_USAGE_ARGS,
  ANTIGRAVITY_USAGE_SUBCOMMAND_ARGS
} from './antigravity-usage-command'
import {
  parseAntigravityUsageStdout,
  readAntigravityErrorEnvelope
} from './antigravity-usage-response'

const SHIM = resolve(__dirname, '../../../../../config/scripts/antigravity/agy-dev-linux')
const NOW = '2029-12-18T12:00:00+00:00'
const RUN_SHIM_AT = [
  'import runpy, sys',
  'from datetime import datetime',
  'script, now, *args = sys.argv[1:]',
  'sys.exit(runpy.run_path(script)["main"]([script, *args], datetime.fromisoformat(now)))'
].join('\n')

function hasPython(): boolean {
  try {
    execFileSync('python3', ['--version'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}

const describeWithPython = process.platform !== 'win32' && hasPython() ? describe : describe.skip

describeWithPython('agy-dev Linux shim', () => {
  let dir: string | undefined
  afterEach(() => {
    if (dir) {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  function runShim(quota: Record<string, unknown>, args: readonly string[]) {
    dir = mkdtempSync(join(tmpdir(), 'agy-dev-'))
    const file = join(dir, 'gemini-quota.json')
    writeFileSync(file, JSON.stringify(quota))
    return spawnSync('python3', ['-c', RUN_SHIM_AT, SHIM, NOW, ...args], {
      encoding: 'utf8',
      env: { ...process.env, ORCA_GEMINI_QUOTA_FILE: file, AGY_REAL_BIN: '/bin/false' }
    })
  }

  const quota = (fetchedAgoMs: number, stale = false) => ({
    provider: 'antigravity',
    account: 'gemini-models',
    fetchedAt: new Date(Date.parse(NOW) - fetchedAgoMs).toISOString(),
    stale,
    weekly: { period: 'weekly', remainingPercent: 53, resetsAt: '2030-01-01T00:00:00.000Z' },
    fiveHour: { period: '5h', remainingPercent: 90, resetsAt: '2030-01-01T05:00:00.000Z' }
  })

  it.each([[ANTIGRAVITY_USAGE_SUBCOMMAND_ARGS], [ANTIGRAVITY_USAGE_ARGS]])(
    'answers %j with gemini-5h and gemini-weekly windows Orca parses',
    (args) => {
      const result = runShim(quota(60_000), args)
      expect(result.status).toBe(0)
      const reading = parseAntigravityUsageStdout(result.stdout)
      expect(reading?.buckets.map((bucket) => bucket.id)).toEqual(['gemini-5h', 'gemini-weekly'])
      expect(reading?.session).toMatchObject({ usedPercent: 10, windowMinutes: 300 })
      expect(reading?.weekly).toMatchObject({ usedPercent: 47, windowMinutes: 10_080 })
      expect(reading?.session?.resetsAt).toBe(Date.parse('2030-01-01T05:00:00.000Z'))
    }
  )

  it('reports quota older than 7 minutes as an agy error envelope', () => {
    const result = runShim(quota(8 * 60_000), ANTIGRAVITY_USAGE_SUBCOMMAND_ARGS)
    expect(result.status).toBe(1)
    expect(parseAntigravityUsageStdout(result.stdout)).toBeNull()
    expect(readAntigravityErrorEnvelope(result.stdout)).toMatch(/stale/)
  })

  it('reports quota the Mac marked stale', () => {
    const result = runShim(quota(0, true), ANTIGRAVITY_USAGE_SUBCOMMAND_ARGS)
    expect(readAntigravityErrorEnvelope(result.stdout)).toMatch(/marked stale/)
  })
})
