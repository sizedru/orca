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
import type { AcpSessionStarted, AcpSessionStartOptions } from '../acp/protocol/acp-session-setup'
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
  let activeSessionId: string | null = null
  let seedPromise: Promise<void> | null = null

  const enrichResponse = async (response: PromptResponse): Promise<PromptResponse> => {
    if (!activeSessionId) {
      return response
    }
    await seedPromise
    let modelUsage = await tailer.readTurnModelUsage(activeSessionId)
    if (Object.keys(modelUsage).length === 0 && response.stopReason !== 'cancelled') {
      await waitMs(FLUSH_RETRY_DELAY_MS)
      modelUsage = await tailer.readTurnModelUsage(activeSessionId)
    }
    return attachMuseTurnModelUsage(response, modelUsage)
  }

  const rawStart = connection.start.bind(connection)
  connection.start = async (
    startOptions: AcpSessionStartOptions,
    received?: (started: AcpSessionStarted) => void
  ): Promise<AcpSessionStarted> => {
    const started = await rawStart(startOptions, (accepted) => {
      activeSessionId = accepted.sessionId
      received?.(accepted)
    })
    activeSessionId = started.sessionId
    if (started.kind !== 'new' || Boolean(connection.kept)) {
      seedPromise = tailer.seedExisting(started.sessionId).catch(() => undefined)
      await seedPromise
    }
    return started
  }

  const rawPrompt = connection.prompt.bind(connection)
  connection.prompt = async (prompt, meta, received, rejected) => {
    const response = await rawPrompt(prompt, meta, undefined, rejected)
    const enriched = await enrichResponse(response)
    received?.(enriched)
    return enriched
  }

  if (connection.earlierPrompt) {
    const rawEarlier = connection.earlierPrompt.bind(connection)
    connection.earlierPrompt = (sentAt) => {
      return rawEarlier(sentAt).then(enrichResponse)
    }
  }

  return connection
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
