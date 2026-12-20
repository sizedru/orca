import { revealTerminalPane } from '@/lib/workspace/activation/reveal-terminal-pane'
import { runtimeEnvironmentIdUnlessTwin } from '@/lib/workspace/ownership/resolve-owner'
import { useAppStore } from '../../../store/index'
import { getStructuredAgentSessionTabsByPaneKey } from '@/components/native-chat/session/status/structured-agent-session-tabs'
import { structuredAgentSessionOwnerForTab } from '@/runtime/native-chat/session-ownership/structured-agent-session-owner'
import { isExecutionHostForWorktree } from '@/lib/workspace/ownership/qualified-worktree-execution-owner'
import { revealDashboardAgent } from '@/components/dashboard/navigation/reveal-dashboard-agent'
import { chatPaneKeySessionId } from '../../../../../shared/agent-session/view/chat-pane-address'
import { parseExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import type { TerminalPaneRevealTarget } from '../../../../../shared/workspace-layout/terminal-surfaces/terminal-pane-reveal'
import {
  isWebTerminalSurfaceTabId,
  toWebTerminalSurfaceTabId
} from '../../../../../shared/workspace-layout/terminal-surface-id'

/** Map host terminal IDs to prefixed client mirrors before reveal; leaf IDs remain stable. */
function toWindowTabId(target: TerminalPaneRevealTarget): string {
  const host = parseExecutionHostId(target.executionHostId)
  const environmentId = host
    ? host.kind === 'runtime'
      ? host.environmentId
      : null
    : // Why: reveal only focuses a tab; a twin keeps the id the caller named.
      runtimeEnvironmentIdUnlessTwin(useAppStore.getState(), target.worktreeId)
  return environmentId && !isWebTerminalSurfaceTabId(target.tabId)
    ? toWebTerminalSurfaceTabId(target.tabId)
    : target.tabId
}

export function registerTerminalPaneRevealIpcBridge(unsubs: (() => void)[]): void {
  unsubs.push(
    window.api.ui.onRevealTerminalPane(({ requestId, ...target }) => {
      let revealed = false
      try {
        const paneKey = `${target.tabId}:${target.leafId}`
        if (chatPaneKeySessionId(paneKey)) {
          const state = useAppStore.getState()
          const tab = getStructuredAgentSessionTabsByPaneKey(state.unifiedTabsByWorktree).get(
            paneKey
          )
          const owner = tab && structuredAgentSessionOwnerForTab(state, tab)
          if (
            tab &&
            tab.worktreeId === target.worktreeId &&
            (!target.executionHostId ||
              (owner &&
                isExecutionHostForWorktree(
                  state,
                  target.worktreeId,
                  target.executionHostId,
                  owner
                )))
          ) {
            revealed = revealDashboardAgent({
              repoId: '',
              worktreeId: target.worktreeId,
              tabId: tab.id,
              leafId: null,
              ...(owner ? { executionHostId: owner } : {})
            })
          }
        } else {
          revealed = revealTerminalPane({ ...target, tabId: toWindowTabId(target) })
        }
      } catch (error) {
        console.error('Failed to reveal terminal pane:', error)
      } finally {
        // Why: main holds the caller's RPC open until this reply, so a throw must still answer.
        window.api.ui.replyTerminalPaneReveal({ requestId, revealed })
      }
    })
  )
}
