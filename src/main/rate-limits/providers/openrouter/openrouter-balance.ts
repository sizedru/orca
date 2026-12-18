import type { OpenRouterBalanceResult } from '../../../../shared/agent-usage/rate-limits/openrouter-balance'
import { readFetchResponseJsonWithinLimit } from '../../../../shared/network/fetch-response-body'
import { getMainHttpClient } from '../../../network/http-client'

const OPENROUTER_CREDITS_URL = 'https://openrouter.ai/api/v1/credits'
const REQUEST_TIMEOUT_MS = 15_000
const MAX_RESPONSE_BYTES = 8_192

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function parseOpenRouterCredits(
  payload: unknown
): { totalCredits: number; totalUsage: number } | null {
  const data = isRecord(payload) ? payload.data : null
  if (!isRecord(data)) {
    return null
  }
  const { total_credits: totalCredits, total_usage: totalUsage } = data
  return typeof totalCredits === 'number' &&
    typeof totalUsage === 'number' &&
    Number.isFinite(totalCredits) &&
    Number.isFinite(totalUsage)
    ? { totalCredits, totalUsage }
    : null
}

export async function fetchOpenRouterBalance(): Promise<OpenRouterBalanceResult> {
  const apiKey = process.env.ORCA_OPENROUTER_API_KEY?.trim()
  if (!apiKey) {
    return { status: 'no-key' }
  }
  const signal = AbortSignal.timeout(REQUEST_TIMEOUT_MS)
  let response: Response
  try {
    response = await getMainHttpClient().fetch(OPENROUTER_CREDITS_URL, {
      method: 'GET',
      headers: { Authorization: `Bearer ${apiKey}`, Accept: 'application/json' },
      redirect: 'error',
      credentials: 'omit',
      signal
    })
  } catch {
    return {
      status: 'error',
      message: signal.aborted ? 'OpenRouter request timed out' : 'OpenRouter request failed'
    }
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined)
    return {
      status: 'error',
      message:
        response.status === 401 || response.status === 403
          ? 'OpenRouter rejected the API key'
          : `OpenRouter returned HTTP ${response.status}`
    }
  }
  try {
    const credits = parseOpenRouterCredits(
      await readFetchResponseJsonWithinLimit<unknown>(response, MAX_RESPONSE_BYTES)
    )
    if (!credits) {
      return { status: 'error', message: 'OpenRouter returned an invalid balance payload' }
    }
    return {
      status: 'ok',
      remainingUsd: credits.totalCredits - credits.totalUsage,
      totalCreditsUsd: credits.totalCredits,
      usedUsd: credits.totalUsage,
      fetchedAt: Date.now()
    }
  } catch {
    return { status: 'error', message: 'OpenRouter returned an invalid balance payload' }
  }
}
