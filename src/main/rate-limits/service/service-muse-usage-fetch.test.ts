import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import type { ProviderRateLimits } from '../../../shared/agent-usage/rate-limits/rate-limit-types'
import { parseMuseUsageStdout } from '../providers/muse/muse-usage-response'
import { getLastKnownUsageWindow } from '../readings/last-known-usage-window'
import { UsageReadingsStore } from '../readings/usage-readings-store'
import { keepMuseWeekly } from './service-muse-usage-fetch'

const READ_AT = Date.UTC(2026, 11, 19, 12)
const NOW = READ_AT + 3 * 60 * 60_000
const WEEKLY_RESET = READ_AT + 36 * 60 * 60_000

function parse(payload: object, now: number): ProviderRateLimits {
  const reading = parseMuseUsageStdout(JSON.stringify({ schemaVersion: 1, ...payload }), now)
  if (reading?.kind !== 'ok') {
    throw new Error('expected a usable reading')
  }
  return reading.limits
}

const started = parse(
  {
    allowance: {
      tier: 'pro',
      window: { usedPercent: 3, resetsAtMs: READ_AT + 60 * 60_000 },
      weekly: { usedPercent: 14, resetsAtMs: WEEKLY_RESET }
    }
  },
  READ_AT
)
const unstarted = (now: number) => parse({ allowance: null, reason: 'server_sent_no_usage' }, now)

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'orca-muse-weekly-'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

async function storedWeekly() {
  const file = join(dir, 'readings.json')
  const writer = new UsageReadingsStore(file, { now: () => READ_AT })
  writer.recordProviderLimits('local', started)
  await writer.flush()
  writer.stop()
  const snapshot = await new UsageReadingsStore(file, { now: () => NOW }).getSnapshot('local')
  return getLastKnownUsageWindow(snapshot, 'muse', 'weekly')
}

it('keeps the weekly reading and its age across polls and a restart', async () => {
  const first = await keepMuseWeekly(unstarted(NOW), started, async () => null)
  const second = await keepMuseWeekly(unstarted(NOW + 60_000), first, async () => null)
  const restarted = await keepMuseWeekly(unstarted(NOW), null, storedWeekly)
  for (const limits of [first, second, restarted]) {
    expect(limits).toMatchObject({
      status: 'ok',
      session: null,
      weekly: { usedPercent: 14, windowMinutes: 10_080, resetsAt: WEEKLY_RESET },
      usageMetadata: { unstartedSession: { weeklyReadAt: READ_AT } }
    })
  }
})

it('drops the weekly reading once it resets or the login may have changed', async () => {
  const lapsed = await keepMuseWeekly(unstarted(WEEKLY_RESET), started, async () => null)
  const signedOut: ProviderRateLimits = { ...started, weekly: null, status: 'unavailable' }
  const otherLogin = await keepMuseWeekly(unstarted(NOW), signedOut, storedWeekly)
  expect(lapsed.weekly).toBeNull()
  expect(otherLogin.weekly).toBeNull()
})
