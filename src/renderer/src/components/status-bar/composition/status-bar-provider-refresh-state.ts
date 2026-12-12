import type { ProviderRateLimits } from '../../../../../shared/agent-usage/rate-limits/rate-limit-types'

export function createStatusBarProviderRefreshState(
  isRefreshing: (
    provider: ProviderRateLimits['provider'],
    status?: ProviderRateLimits['status']
  ) => boolean,
  providers: readonly ProviderRateLimits[]
): (provider: ProviderRateLimits['provider']) => boolean {
  return (provider) =>
    isRefreshing(provider, providers.find((entry) => entry.provider === provider)?.status)
}
