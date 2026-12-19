import type { PromptResponse } from '../generated/acp-protocol.generated'
import type { AcpSessionStarted, AcpSessionStartOptions } from '../protocol/acp-session-setup'
import type { AcpStructuredConnection } from './acp-structured-connection'

export type AcpTurnUsageSource = {
  /** Skips spend the session's file already holds, so a resumed chat never re-bills it. */
  seed: (sessionId: string) => Promise<void>
  attach: (sessionId: string, response: PromptResponse) => Promise<PromptResponse>
}

/** Adds the turn usage an agent saves to disk but leaves out of its prompt responses. */
export function wrapAcpConnectionWithTurnUsage<Connection extends AcpStructuredConnection>(
  connection: Connection,
  source: AcpTurnUsageSource
): Connection {
  let activeSessionId: string | null = null
  let seedPromise: Promise<void> | null = null

  const enrichResponse = async (response: PromptResponse): Promise<PromptResponse> => {
    if (!activeSessionId) {
      return response
    }
    await seedPromise
    return source.attach(activeSessionId, response)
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
      seedPromise = source.seed(started.sessionId).catch(() => undefined)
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
