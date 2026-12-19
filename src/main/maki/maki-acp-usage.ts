import { open } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { PromptResponse } from '../acp/generated/acp-protocol.generated'
import { createAcpAgentConnection } from '../acp/process/acp-agent-connection'
import type { AcpAgentConnection } from '../acp/process/acp-agent-connection'
import type { ConnectAcpAgent } from '../acp/process/acp-structured-connection'
import {
  wrapAcpConnectionWithTurnUsage,
  type AcpTurnUsageSource
} from '../acp/process/acp-turn-usage-connection'
import { isUsageRecord } from '../usage-pricing/token-usage-normalizer'

const TAIL_BYTES = 64 * 1024
const META_LINE = '{"t":"meta"'
// Maki answers the prompt just before it saves the turn.
const SAVE_POLL_MS = 50
const SAVE_POLL_ATTEMPTS = 20

type MakiTotals = { input: number; output: number; cacheRead: number; cacheWrite: number }
const ZERO: MakiTotals = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }

function count(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0
}

function parseTotals(line: string): MakiTotals | null {
  try {
    const usage = (JSON.parse(line) as { token_usage?: unknown }).token_usage
    return isUsageRecord(usage)
      ? {
          input: count(usage.input_tokens),
          output: count(usage.output_tokens),
          cacheRead: count(usage.cache_read_input_tokens),
          cacheWrite: count(usage.cache_creation_input_tokens)
        }
      : null
  } catch {
    return null
  }
}

/** The session's running totals from its newest complete `meta` line, read from the file's end. */
export async function readMakiSessionTotals(path: string): Promise<MakiTotals | null> {
  const handle = await open(path, 'r').catch(() => null)
  if (!handle) {
    return null
  }
  try {
    const { size } = await handle.stat()
    for (let length = Math.min(TAIL_BYTES, size); length > 0;) {
      const { buffer, bytesRead } = await handle.read(
        Buffer.alloc(length),
        0,
        length,
        size - length
      )
      const tail = buffer.subarray(0, bytesRead)
      const end = tail.lastIndexOf(0x0a)
      const start = end === -1 ? -1 : tail.subarray(0, end).lastIndexOf(`\n${META_LINE}`)
      if (start >= 0) {
        const line = tail.subarray(start + 1, end)
        const lineEnd = line.indexOf(0x0a)
        return parseTotals((lineEnd === -1 ? line : line.subarray(0, lineEnd)).toString('utf8'))
      }
      if (length === size) {
        return null
      }
      length = Math.min(length * 4, size)
    }
    return null
  } catch {
    return null
  } finally {
    await handle.close().catch(() => undefined)
  }
}

export function makiTurnUsageSource(sessionsDir: string): AcpTurnUsageSource {
  const seen = new Map<string, MakiTotals>()
  const read = (sessionId: string) => readMakiSessionTotals(join(sessionsDir, `${sessionId}.jsonl`))
  return {
    seed: async (sessionId) => {
      const totals = await read(sessionId)
      if (totals) {
        seen.set(sessionId, totals)
      }
    },
    attach: async (sessionId, response): Promise<PromptResponse> => {
      const before = seen.get(sessionId) ?? ZERO
      for (let attempt = 0; attempt < SAVE_POLL_ATTEMPTS; attempt += 1) {
        const totals = await read(sessionId)
        if (totals) {
          const inputTokens = totals.input - before.input
          const outputTokens = totals.output - before.output
          const cachedReadTokens = totals.cacheRead - before.cacheRead
          const cachedWriteTokens = totals.cacheWrite - before.cacheWrite
          const deltas = [inputTokens, outputTokens, cachedReadTokens, cachedWriteTokens]
          if (deltas.some((delta) => delta !== 0)) {
            seen.set(sessionId, totals)
            return deltas.some((delta) => delta < 0)
              ? response
              : {
                  ...response,
                  usage: {
                    inputTokens,
                    outputTokens,
                    cachedReadTokens,
                    cachedWriteTokens,
                    totalTokens: deltas.reduce((sum, delta) => sum + delta, 0)
                  }
                }
          }
        }
        await new Promise((resolve) => setTimeout(resolve, SAVE_POLL_MS))
      }
      return response
    }
  }
}

export const connectMakiAcpAgent: ConnectAcpAgent<AcpAgentConnection> = (launch, options) => {
  const stateHome = launch.env?.XDG_STATE_HOME?.trim() || join(homedir(), '.local', 'state')
  return wrapAcpConnectionWithTurnUsage(
    createAcpAgentConnection(launch, options),
    makiTurnUsageSource(join(stateHome, 'maki', 'sessions'))
  )
}
