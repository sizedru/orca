import { useEffect, useRef, useState } from 'react'
import { useAppStore } from '@/store/index'
import { useShallow } from '@/store/shallow'
import type { PromptCacheCountdownSelection } from '../../../sidebar/workspace-card/activity/prompt-cache-timer-selection'

/** Any agent's answer ending starts the prompt-cache countdown; the next turn clears it. */
export function useNativeChatCacheCountdown(
  isWorking: boolean
): PromptCacheCountdownSelection | null {
  const [enabled, ttlMs] = useAppStore(
    useShallow(
      (s) =>
        [s.settings?.promptCacheTimerEnabled ?? false, s.settings?.promptCacheTtlMs ?? 0] as const
    )
  )
  const [endedAt, setEndedAt] = useState<number | null>(null)
  const wasWorking = useRef(isWorking)
  useEffect(() => {
    if (isWorking) {
      setEndedAt(null)
    } else if (wasWorking.current) {
      setEndedAt(Date.now())
    }
    wasWorking.current = isWorking
  }, [isWorking])
  return enabled && ttlMs > 0 && !isWorking && endedAt !== null
    ? { startedAt: endedAt, ttlMs }
    : null
}
