import { useAppStore } from '@/store/index'
import { useShallow } from '@/store/shallow'
import type { AgentSessionLatestTurn } from '../../../../../../shared/agent-session/agent-session-wire'
import type { StructuredAgentHostClock } from '../../../../../../shared/agent-session/view/live-read/structured-agent-session-reducer'
import type { PromptCacheCountdownSelection } from '../../../sidebar/workspace-card/activity/prompt-cache-timer-selection'

/** When the chat's latest turn ended, on this client's clock; null while it runs or never ended. */
export function structuredLatestTurnEndedAt(
  latestTurn: AgentSessionLatestTurn | null | undefined,
  hostClock: StructuredAgentHostClock | null | undefined
): number | null {
  const turn = latestTurn?.turn
  if (!turn || turn.state === 'running' || turn.completedAt === undefined) {
    return null
  }
  return hostClock
    ? turn.completedAt + (hostClock.receivedAt - hostClock.hostNow)
    : turn.completedAt
}

/** Any agent's latest answer ending starts the prompt-cache countdown; a running turn hides it. */
export function useNativeChatCacheCountdown(
  isWorking: boolean,
  endedAt: number | null | undefined
): PromptCacheCountdownSelection | null {
  const [enabled, ttlMs] = useAppStore(
    useShallow(
      (s) =>
        [s.settings?.promptCacheTimerEnabled ?? false, s.settings?.promptCacheTtlMs ?? 0] as const
    )
  )
  return enabled && ttlMs > 0 && !isWorking && endedAt != null
    ? { startedAt: endedAt, ttlMs }
    : null
}
