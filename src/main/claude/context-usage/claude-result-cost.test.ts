import { expect, it } from 'vitest'
import { ClaudeResultCost } from './claude-result-cost'

it('uses a kept Claude process’s first cumulative cost and tokens as a baseline', () => {
  const model = 'claude-opus-5-5'
  const resultCost = new ClaudeResultCost({ initialSessionCost: () => null }, () => model)
  resultCost.adoptKeptProcess()

  expect(
    resultCost.record(
      {
        total_cost_usd: 61.79,
        modelUsage: {
          [model]: {
            inputTokens: 200_000,
            outputTokens: 500_000,
            cacheReadInputTokens: 130_000_000
          }
        }
      },
      'turn-before-restart',
      1
    )
  ).toEqual({ cost: { amount: 61.79, currency: 'USD', source: 'reported', capturedAt: 1 } })

  expect(
    resultCost.record(
      {
        total_cost_usd: 62.09,
        modelUsage: {
          [model]: {
            inputTokens: 200_500,
            outputTokens: 502_000,
            cacheReadInputTokens: 131_000_000
          }
        }
      },
      'next-turn',
      2
    )
  ).toEqual({
    cost: { amount: 62.09, currency: 'USD', source: 'reported', capturedAt: 2 },
    turnCost: {
      amount: 0.3,
      currency: 'USD',
      source: 'reported',
      model,
      tokens: { freshInput: 500, output: 2000, cacheRead: 1_000_000, cacheWrite: 0 },
      capturedAt: 2
    }
  })
})

it('keeps saved spend separate from the first report after a new Claude process starts', () => {
  const resultCost = new ClaudeResultCost(
    { initialSessionCost: () => ({ amount: 3, currency: 'USD', capturedAt: 1 }) },
    () => undefined
  )

  expect(resultCost.record({ total_cost_usd: 0.1 }, 'first-turn', 2)).toEqual({
    cost: { amount: 3.1, currency: 'USD', source: 'reported', capturedAt: 2 },
    turnCost: { amount: 0.1, currency: 'USD', source: 'reported', capturedAt: 2 }
  })
})
