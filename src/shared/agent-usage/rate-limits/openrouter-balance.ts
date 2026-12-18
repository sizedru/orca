export type OpenRouterBalanceResult =
  | {
      status: 'ok'
      remainingUsd: number
      totalCreditsUsd: number
      usedUsd: number
      fetchedAt: number
    }
  | { status: 'no-key' }
  | { status: 'error'; message: string }
