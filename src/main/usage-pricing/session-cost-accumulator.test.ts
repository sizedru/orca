import { expect, it } from 'vitest'
import { SessionCostAccumulator } from './session-cost-accumulator'
import { normalizeTurnTokenUsage } from './token-usage-normalizer'

it('replaces a resumed turn estimate with its reported delta without billing replayed spend again', () => {
  const costs = new SessionCostAccumulator()
  costs.bindJournal({
    initialSessionCost: () => ({ amount: 0.8, currency: 'USD', capturedAt: 1 })
  })
  costs.seedReplayedProcessCost(0.8)
  const tokens = normalizeTurnTokenUsage({
    inputTokens: 2000,
    cachedReadTokens: 1000,
    outputTokens: 1000,
    totalTokens: 3000
  })
  expect(tokens).toMatchObject({ freshInput: 1000, cacheRead: 1000, output: 1000 })
  const estimate = costs.recordTurnTokens({
    turnKey: 'turn',
    slices: [{ model: 'gpt-5.1', tokens: tokens! }],
    capturedAt: 2
  })
  expect(estimate?.cost).toMatchObject({ amount: 0.8, estimatedAmount: 0.011375 })
  expect(
    costs.recordCumulativeReported({
      turnKey: 'turn',
      amount: 0.82,
      currency: 'USD',
      capturedAt: 3
    })
  ).toEqual({
    cost: { amount: 0.82, source: 'reported', currency: 'USD', capturedAt: 3 },
    turnCost: {
      amount: 0.02,
      source: 'reported',
      currency: 'USD',
      model: 'gpt-5.1',
      tokens: { freshInput: 1000, cacheRead: 1000, cacheWrite: 0, output: 1000 },
      capturedAt: 3
    }
  })
  expect(
    costs.recordCumulativeReported({
      turnKey: 'turn',
      amount: 0.82,
      currency: 'USD',
      capturedAt: 4
    })
  ).toBeNull()
})
