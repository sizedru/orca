import type { Translate } from '@/i18n/use-translate'
import type { ProviderRateLimits } from '../../../../../shared/agent-usage/rate-limits/rate-limit-types'
import { getUnstartedSessionLines } from '../../../../../shared/agent-usage/status-copy/unstarted-session-copy'
import { formatTimeAgo } from './provider-usage-panel'

/** Why the 5h reading is missing and how old the weekly one is, joined for one spot; null otherwise. */
export function formatUnstartedSessionNote(
  p: ProviderRateLimits,
  t: Translate,
  separator: string
): string | null {
  const readAt = p.usageMetadata?.unstartedSession?.weeklyReadAt
  const lines = getUnstartedSessionLines(p, t, readAt ? formatTimeAgo(readAt, t) : null)
  return lines.length > 0 ? lines.join(separator) : null
}
