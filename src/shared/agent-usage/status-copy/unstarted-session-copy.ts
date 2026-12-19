import type { UsageCopyTranslate } from './usage-copy-translate'

type UnstartedSessionSource = {
  weekly: object | null
  // Open so a phone can pass its loosely decoded snapshot.
  usageMetadata?: object
}

/** Lines for a login whose next 5h window opens on first use; empty for every other reading. */
export function getUnstartedSessionLines(
  p: UnstartedSessionSource,
  t: UsageCopyTranslate,
  weeklyReadAgo?: string | null
): string[] {
  const metadata = p.usageMetadata
  if (!metadata || !('unstartedSession' in metadata) || !metadata.unstartedSession) {
    return []
  }
  const session = t('usage.unstartedSession.session', 'New 5h window not started yet')
  if (!p.weekly) {
    return [session]
  }
  return [
    session,
    weeklyReadAgo
      ? t('usage.unstartedSession.weeklyReadAgo', 'Weekly: last known reading, {{time}}', {
          time: weeklyReadAgo
        })
      : t('usage.unstartedSession.weekly', 'Weekly: last known reading')
  ]
}
