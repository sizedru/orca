import { expect, it } from 'vitest'
import { buildUsageExportRow, usageExportTurnSettled } from './usage-export-row'

const payload = JSON.stringify({
  itemId: 'turn-1',
  revision: 7,
  body: {
    kind: 'turn',
    turnId: 't1',
    state: 'completed',
    startedAt: 1_000,
    completedAt: 5_000,
    durationMs: 4_000,
    contextUsage: {
      turnCost: {
        amount: 0.5,
        currency: 'USD',
        source: 'openrouter',
        model: 'opencode-go/grok-4.7',
        tokens: { freshInput: 10, output: 20, cacheRead: 300, cacheWrite: 4 }
      }
    }
  }
})

const source = {
  sessionId: 's1',
  epoch: 'e1',
  itemId: 'turn-1',
  revision: 7,
  sequence: 42,
  lifecycleState: 'completed',
  payloadJson: payload,
  agent: 'maki',
  workspaceId: 'repo-1::/work/app'
}

const rate = {
  provider: 'openrouter',
  modelKey: 'x-ai/grok-4.7',
  inputPerMillionUsd: 1_000,
  outputPerMillionUsd: 2_000,
  cacheReadPerMillionUsd: 100,
  cacheWritePerMillionUsd: 500,
  contextWindowTokens: null
}
const lookup = () => rate

it('maps a persisted turn row to an export row and waits for late cost revisions', () => {
  expect(buildUsageExportRow(source, 'denis', lookup)).toEqual({
    turnId: 'denis:s1:e1:turn-1',
    revision: 7,
    host: 'denis',
    agent: 'maki',
    model: 'opencode-go/grok-4.7',
    sessionId: 's1',
    workspaceId: 'repo-1::/work/app',
    workspacePath: '/work/app',
    startedAt: new Date(1_000),
    completedAt: new Date(5_000),
    durationMs: 4_000,
    inputTokens: 10,
    outputTokens: 20,
    cacheReadTokens: 300,
    cacheWriteTokens: 4,
    costAmount: 0.5,
    currency: 'USD',
    costSource: 'openrouter',
    priceAmount: 0.082,
    priceInput: 1_000,
    priceOutput: 2_000,
    priceCacheRead: 100,
    priceCacheWrite: 500,
    priceModel: 'openrouter/x-ai/grok-4.7'
  })
  expect(buildUsageExportRow(source, 'denis', () => null)?.priceAmount).toBeNull()
  const untimed = { ...source, payloadJson: payload.replace('"durationMs":4000,', '') }
  expect(untimed.payloadJson).not.toContain('durationMs')
  expect(buildUsageExportRow(untimed, 'denis', lookup)?.durationMs).toBe(4_000)
  expect(usageExportTurnSettled(source, 5_000 + 44_000)).toBe(false)
  expect(usageExportTurnSettled(source, 5_000 + 45_000)).toBe(true)
  expect(usageExportTurnSettled({ ...source, lifecycleState: 'running' }, 1e12)).toBe(false)
})
