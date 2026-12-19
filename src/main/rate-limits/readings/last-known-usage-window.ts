import type { RateLimitWindow } from '../../../shared/agent-usage/rate-limits/rate-limit-types'
import {
  buildUsageReadingSeriesKey,
  DEFAULT_USAGE_READINGS_ACCOUNT_KEY,
  LOCAL_USAGE_READINGS_HOST_ID,
  type UsageReadingsSnapshot
} from '../../../shared/agent-usage/rate-limits/usage-readings-types'

/** A window's latest reading and when it was taken (Unix ms). */
export type LastKnownUsageWindow = { window: RateLimitWindow; readAt: number }

export function getLastKnownUsageWindow(
  snapshot: UsageReadingsSnapshot,
  provider: string,
  windowKey: string
): LastKnownUsageWindow | null {
  const key = buildUsageReadingSeriesKey(
    LOCAL_USAGE_READINGS_HOST_ID,
    provider,
    DEFAULT_USAGE_READINGS_ACCOUNT_KEY,
    windowKey
  )
  const series = snapshot.series[key]
  const last = series?.points.at(-1)
  if (!last) {
    return null
  }
  const [readAtSec, usedPercent, resetsAtSec] = last
  return {
    window: {
      usedPercent,
      windowMinutes: series.windowMinutes,
      resetsAt: resetsAtSec === null ? null : resetsAtSec * 1000,
      resetDescription: null
    },
    readAt: readAtSec * 1000
  }
}
