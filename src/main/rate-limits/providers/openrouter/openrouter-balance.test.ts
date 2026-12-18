import { expect, it } from 'vitest'
import { parseOpenRouterCredits } from './openrouter-balance'

it('reads total credits and usage from the credits endpoint payload', () => {
  expect(parseOpenRouterCredits({ data: { total_credits: 25.5, total_usage: 10.25 } })).toEqual({
    totalCredits: 25.5,
    totalUsage: 10.25
  })
  expect(parseOpenRouterCredits({ data: { total_credits: '25', total_usage: 1 } })).toBeNull()
})
