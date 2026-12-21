import { expect, it } from 'vitest'
import { CodexTurnCost } from './codex-turn-cost'

it('charges only the request above the threshold at long rates, counting writes and reasoning once', () => {
  const costs = new CodexTurnCost({}, () => 'gpt-6.1-terra')
  const first = {
    inputTokens: 272000,
    cachedInputTokens: 270000,
    cacheWriteInputTokens: 2000,
    outputTokens: 1000,
    reasoningOutputTokens: 200,
    totalTokens: 273000
  }
  costs.record({ tokenUsage: { last: first, total: first } }, 'turn', 1)
  const next = {
    tokenUsage: {
      last: { ...first, inputTokens: 273000, totalTokens: 274000 },
      total: {
        inputTokens: 545000,
        cachedInputTokens: 540000,
        cacheWriteInputTokens: 4000,
        outputTokens: 2000,
        reasoningOutputTokens: 400,
        totalTokens: 547000
      }
    }
  }
  expect(costs.record(next, 'turn', 2)?.turnCost).toMatchObject({
    amount: 0.0625,
    tokens: { freshInput: 1000, cacheRead: 540000, cacheWrite: 4000, output: 2000 }
  })
  expect(costs.record(next, 'turn', 3)).toBeNull()
})
