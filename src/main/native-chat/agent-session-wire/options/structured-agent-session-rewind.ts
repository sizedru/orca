import type { AgentSessionRewindSupport } from '../../../../shared/agent-session/lifecycle/rewind/agent-session-rewind'
import {
  agentSessionProviderHandleChainHead,
  type AgentSessionProviderHandleChain
} from '../../../../shared/agent-session/lifecycle/provider-handles/agent-session-provider-handle'

export function structuredAgentSessionRewind(
  phase: string | undefined,
  agent: string,
  sessionId: string,
  providerHandles: AgentSessionProviderHandleChain | undefined,
  readProviderSupport: () => AgentSessionRewindSupport | undefined
): AgentSessionRewindSupport {
  const unsupported = { supported: false, reason: 'unsupported' } as const
  if (phase === 'prepared' || phase === 'provider-succeeded') {
    return { supported: false, reason: 'outcome-unknown' }
  }
  const rewind = readProviderSupport() ?? unsupported
  if (!rewind.supported || agent !== 'mistral-vibe') {
    return rewind
  }
  const nativeId =
    providerHandles && agentSessionProviderHandleChainHead(providerHandles)?.handle.nativeId
  return nativeId ? { ...rewind, vibe: { sessionId, nativeId } } : unsupported
}
