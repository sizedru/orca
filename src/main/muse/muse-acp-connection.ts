import type { PromptResponse } from '../acp/generated/acp-protocol.generated'
import {
  createAcpAgentConnection,
  type AcpAgentConnection,
  type AcpAgentConnectionOptions
} from '../acp/process/acp-agent-connection'
import type {
  AcpStructuredConnection,
  ConnectAcpAgent
} from '../acp/process/acp-structured-connection'
import { wrapAcpConnectionWithTurnUsage } from '../acp/process/acp-turn-usage-connection'
import type { ProviderProcessLaunch } from '../provider-process/provider-process-launch'
import { isUsageRecord } from '../usage-pricing/token-usage-normalizer'
import { isMuseContributorModel } from './muse-contributor-models'
import {
  MuseSessionUsageTailer,
  resolveMuseAcpSessionsDir,
  type MuseTurnModelTokens
} from './muse-acp-usage-tailer'

const FLUSH_RETRY_DELAY_MS = 25

function extractLaunchedContributorModel(args: readonly string[]): string | undefined {
  for (let index = 0; index < args.length; index += 1) {
    if (args[index] === '--model') {
      const candidate = args[index + 1]
      return candidate && isMuseContributorModel(candidate) ? candidate : undefined
    }
  }
  return undefined
}

export function attachMuseTurnModelUsage(
  response: PromptResponse,
  modelUsage: Readonly<Record<string, MuseTurnModelTokens>>
): PromptResponse {
  if (Object.keys(modelUsage).length === 0) {
    return response
  }
  const existingMeta = isUsageRecord(response._meta) ? response._meta : {}
  const existingUsage = isUsageRecord(existingMeta.usage) ? existingMeta.usage : {}
  return {
    ...response,
    _meta: {
      ...existingMeta,
      usage: {
        ...existingUsage,
        modelUsage
      }
    }
  }
}

function waitMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

export function wrapMuseAcpConnectionWithUsage<Connection extends AcpStructuredConnection>(
  connection: Connection,
  tailer: MuseSessionUsageTailer
): Connection {
  return wrapAcpConnectionWithTurnUsage(connection, {
    seed: (sessionId) => tailer.seedExisting(sessionId),
    attach: async (sessionId, response) => {
      let modelUsage = await tailer.readTurnModelUsage(sessionId)
      if (Object.keys(modelUsage).length === 0 && response.stopReason !== 'cancelled') {
        await waitMs(FLUSH_RETRY_DELAY_MS)
        modelUsage = await tailer.readTurnModelUsage(sessionId)
      }
      return attachMuseTurnModelUsage(response, modelUsage)
    }
  })
}

export const connectMuseAcpAgent: ConnectAcpAgent<AcpAgentConnection> = (
  launch: ProviderProcessLaunch,
  options: AcpAgentConnectionOptions
) => {
  const connection = createAcpAgentConnection(launch, options)
  if (launch.args.includes('--no-session-log')) {
    return connection
  }
  const sessionsDir = resolveMuseAcpSessionsDir(launch.env ?? {})
  const tailer = new MuseSessionUsageTailer(
    sessionsDir,
    extractLaunchedContributorModel(launch.args)
  )
  return wrapMuseAcpConnectionWithUsage(connection, tailer)
}
