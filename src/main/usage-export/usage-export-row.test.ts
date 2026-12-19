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

it('maps a persisted turn row to an export row and waits for late cost revisions', () => {
  expect(buildUsageExportRow(source, 'denis')).toEqual({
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
    costSource: 'openrouter'
  })
  const untimed = { ...source, payloadJson: payload.replace('"durationMs":4000,', '') }
  expect(untimed.payloadJson).not.toContain('durationMs')
  expect(buildUsageExportRow(untimed, 'denis')?.durationMs).toBe(4_000)
  expect(usageExportTurnSettled(source, 5_000 + 44_000)).toBe(false)
  expect(usageExportTurnSettled(source, 5_000 + 45_000)).toBe(true)
  expect(usageExportTurnSettled({ ...source, lifecycleState: 'running' }, 1e12)).toBe(false)
})
