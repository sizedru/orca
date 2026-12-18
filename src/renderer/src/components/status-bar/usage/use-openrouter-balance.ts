import { useCallback, useEffect, useState } from 'react'
import type { OpenRouterBalanceResult } from '../../../../../shared/agent-usage/rate-limits/openrouter-balance'

const REFRESH_INTERVAL_MS = 10 * 60_000

export function useOpenRouterBalance(): {
  balance: OpenRouterBalanceResult | null
  refresh: () => void
} {
  const [balance, setBalance] = useState<OpenRouterBalanceResult | null>(null)
  const refresh = useCallback((): void => {
    const read = window.api.rateLimits.openRouterBalance
    if (!read) {
      return
    }
    void read()
      .then(setBalance)
      .catch(() => setBalance({ status: 'error', message: 'OpenRouter balance is unavailable' }))
  }, [])
  useEffect(() => {
    refresh()
    const timer = setInterval(refresh, REFRESH_INTERVAL_MS)
    return () => clearInterval(timer)
  }, [refresh])
  return { balance, refresh }
}
