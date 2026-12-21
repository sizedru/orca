import { expect, it, vi } from 'vitest'
import { totalPriceUsd } from '../../usage-pricing/turn-price-details'
import { ClaudeResultCost } from './claude-result-cost'

it('counts a Claude process’s first running totals as neither turn nor session spend', () => {
  const model = 'claude-opus-5-5'
  const resultCost = new ClaudeResultCost({ initialSessionCost: () => null }, () => model)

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
  ).toBeUndefined()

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
  ).toMatchObject({
    cost: { amount: 0.3, currency: 'USD', source: 'reported', capturedAt: 2 },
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

it('counts everything after /clear restarts the running totals', () => {
  const model = 'claude-opus-5-5'
  const resultCost = new ClaudeResultCost({ initialSessionCost: () => null }, () => model)
  const usage = (outputTokens: number) => ({ [model]: { inputTokens: 10, outputTokens } })

  resultCost.record({ total_cost_usd: 5, modelUsage: usage(9_000) }, 'resumed', 1)
  resultCost.record({ total_cost_usd: 5.5, modelUsage: usage(10_000) }, 'before-clear', 2)

  expect(
    resultCost.record({ total_cost_usd: 0.2, modelUsage: usage(400) }, 'after-clear', 3)?.turnCost
  ).toMatchObject({
    amount: 0.2,
    currency: 'USD',
    source: 'reported',
    model,
    tokens: { freshInput: 10, output: 400, cacheRead: 0, cacheWrite: 0 },
    capturedAt: 3
  })
})

it('prices a new chat’s first turn exactly when the process totals are only that turn', () => {
  const model = 'claude-sonnet-5-5'
  const resultCost = new ClaudeResultCost({ initialSessionCost: () => null }, () => model)

  expect(
    resultCost.record(
      {
        total_cost_usd: 0.17,
        usage: { input_tokens: 4, output_tokens: 373, cache_creation_input_tokens: 40_000 },
        modelUsage: {
          [model]: { inputTokens: 1221, outputTokens: 391, cacheCreationInputTokens: 40_000 }
        }
      },
      'first',
      1
    )?.cost
  ).toEqual({ amount: 0.17, currency: 'USD', source: 'reported', capturedAt: 1 })
})

it('prices a new chat’s first turn exactly when a helper model also ran', () => {
  const model = 'claude-sonnet-5-5'
  const resultCost = new ClaudeResultCost(
    { initialSessionCost: () => null },
    () => model,
    () => false
  )

  expect(
    resultCost.record(
      {
        total_cost_usd: 0.0991,
        usage: {
          input_tokens: 4,
          output_tokens: 514,
          cache_read_input_tokens: 75_033,
          cache_creation_input_tokens: 33_608
        },
        modelUsage: {
          'claude-haiku-5-5': { inputTokens: 11_440, outputTokens: 26 },
          [model]: {
            inputTokens: 4,
            outputTokens: 514,
            cacheReadInputTokens: 75_033,
            cacheCreationInputTokens: 33_608
          }
        }
      },
      'first',
      1
    )?.cost
  ).toEqual({ amount: 0.0991, currency: 'USD', source: 'reported', capturedAt: 1 })
})

it('stays a baseline when the launch says resumed but the first totals look like one turn', () => {
  const model = 'claude-sonnet-5-5'
  const resultCost = new ClaudeResultCost(
    { initialSessionCost: () => null },
    () => model,
    () => true
  )

  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const recorded = resultCost.record(
    {
      total_cost_usd: 0.17,
      usage: { input_tokens: 4, output_tokens: 373, cache_creation_input_tokens: 40_000 },
      modelUsage: {
        [model]: { inputTokens: 9, outputTokens: 400, cacheCreationInputTokens: 40_000 }
      }
    },
    'first',
    1
  )
  expect(recorded?.turnCost).toMatchObject({ source: 'openrouter', check: true })
  expect(warn).toHaveBeenCalled()
  warn.mockRestore()
})

it('prices the per-model change in hourly writes and searches without replaying the fresh turn', () => {
  const model = 'claude-sonnet-5-5'
  const costs = new ClaudeResultCost(
    { initialSessionCost: () => null },
    () => model,
    () => false
  )
  const first = costs.record(
    {
      total_cost_usd: 1,
      usage: { cache_creation_input_tokens: 50 },
      modelUsage: {
        [model]: { cacheCreationInputTokens: 100, cacheCreationEphemeral1hInputTokens: 100 },
        'claude-haiku-5-5': { inputTokens: 1000, webSearchRequests: 1 }
      }
    },
    'one',
    1
  )
  expect(first?.turnCost).toMatchObject({
    source: 'reported',
    amount: 1,
    tokens: { freshInput: 1000, cacheWrite: 100 }
  })
  const second = costs.record(
    {
      total_cost_usd: 1.1602526,
      modelUsage: {
        [model]: {
          inputTokens: 551,
          outputTokens: 1404,
          cacheReadInputTokens: 1053703,
          cacheCreationInputTokens: 4011,
          cacheCreationEphemeral1hInputTokens: 4011
        },
        'claude-haiku-5-5': { inputTokens: 31328, outputTokens: 2127, webSearchRequests: 3 }
      }
    },
    'two',
    2
  )
  expect(totalPriceUsd(second?.turnCost?.priceDetails ?? [])).toBe(0.1602526)
})
