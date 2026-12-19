import type { ProviderRateLimits } from '../../../shared/agent-usage/rate-limits/rate-limit-types'
import type { LastKnownUsageWindow } from '../readings/last-known-usage-window'
import { disabledUsageSnapshot, providerDisabledUsageSnapshot } from './disabled-usage-snapshot'
import {
  settleSiblingProviderFetch,
  settleSiblingProviderResult,
  type SettledProviderResult
} from './service-sibling-provider-result'

export function resolveMuseDisabledSnapshot(
  previous: ProviderRateLimits | null,
  hasDisabledMuseOverride: boolean
): ProviderRateLimits {
  return hasDisabledMuseOverride
    ? (previous ?? disabledUsageSnapshot('muse'))
    : providerDisabledUsageSnapshot('muse')
}

export function resolveMuseCycleState(options: {
  museEnabledAtStart: boolean
  museEnabledNow: boolean
  aborted: boolean
  settled: SettledProviderResult
  beforeFetch: ProviderRateLimits | null
  current: ProviderRateLimits | null
  hasDisabledMuseOverride: boolean
  applyStalePolicy: (
    fresh: ProviderRateLimits,
    previous: ProviderRateLimits | null
  ) => ProviderRateLimits
  onSettled: (reading: ProviderRateLimits) => void
}): ProviderRateLimits | null {
  const shouldApply = options.museEnabledAtStart && options.museEnabledNow && !options.aborted
  const muse = settleSiblingProviderResult('muse', options.settled)
  if (shouldApply) {
    options.onSettled(muse)
  }
  if (!options.museEnabledNow) {
    return resolveMuseDisabledSnapshot(options.beforeFetch, options.hasDisabledMuseOverride)
  }
  return shouldApply ? options.applyStalePolicy(muse, options.beforeFetch) : options.current
}

export function startMuseUsageFetch(options: {
  signal: AbortSignal
  enabled: boolean
  previous: ProviderRateLimits | null
  hasDisabledMuseOverride: boolean
  withFetchingStatus: (previous: ProviderRateLimits | null) => ProviderRateLimits
  onBeforeFetch: (beforeFetch: ProviderRateLimits) => void
  readStoredWeekly: () => Promise<LastKnownUsageWindow | null>
}): Promise<SettledProviderResult> {
  const beforeFetch = options.enabled
    ? options.withFetchingStatus(options.previous)
    : resolveMuseDisabledSnapshot(options.previous, options.hasDisabledMuseOverride)
  if (beforeFetch !== options.previous) {
    options.onBeforeFetch(beforeFetch)
  }
  return prepareMuseUsageFetch(options.signal, options.enabled, beforeFetch, (fresh) =>
    keepMuseWeekly(fresh, options.previous, options.readStoredWeekly)
  )
}

/** Between 5h windows Muse reports nothing, so the last weekly reading stands until its own reset. */
export async function keepMuseWeekly(
  fresh: ProviderRateLimits,
  previous: ProviderRateLimits | null,
  readStoredWeekly: () => Promise<LastKnownUsageWindow | null>
): Promise<ProviderRateLimits> {
  if (!fresh.usageMetadata?.unstartedSession) {
    return fresh
  }
  // A signed-out or disabled slot may have belonged to another login, so nothing older counts.
  const known: LastKnownUsageWindow | null = previous?.weekly
    ? {
        window: previous.weekly,
        readAt: previous.usageMetadata?.unstartedSession?.weeklyReadAt ?? previous.updatedAt
      }
    : previous?.status === 'unavailable'
      ? null
      : await readStoredWeekly()
  if (!known?.window.resetsAt || known.window.resetsAt <= fresh.updatedAt) {
    return fresh
  }
  return {
    ...fresh,
    weekly: known.window,
    planType: previous?.planType ?? null,
    usageMetadata: { ...fresh.usageMetadata, unstartedSession: { weeklyReadAt: known.readAt } }
  }
}

export function prepareMuseUsageFetch(
  signal: AbortSignal,
  enabled: boolean,
  previous: ProviderRateLimits,
  complete: (fresh: ProviderRateLimits) => Promise<ProviderRateLimits>
) {
  return settleSiblingProviderFetch(
    enabled
      ? import('../providers/muse/muse-usage-fetcher').then(({ fetchMuseRateLimits }) =>
          fetchMuseRateLimits({ signal }).then(complete)
        )
      : Promise.resolve(previous)
  )
}
