import { AgentSessionPriceDetailsSchema } from '../../shared/agent-session/conversation-context/agent-session-context-usage-schema'
import type { AgentSessionPricePart } from '../../shared/agent-session/conversation-context/agent-session-context-usage'
import { pricePart, totalPriceUsd } from '../usage-pricing/turn-price-details'
import type { ModelPricingRate } from '../usage-pricing/models-dev-catalog'
import { isUsageRecord } from '../usage-pricing/token-usage-normalizer'

export const USAGE_EXPORT_SETTLE_MS = 45_000

export type UsageExportSourceRow = {
  sessionId: string
  epoch: string
  itemId: string
  revision: number
  sequence: number
  lifecycleState: string | null
  payloadJson: string
  agent: string
  workspaceId: string
}

export type UsageExportRow = {
  turnId: string
  revision: number
  host: string
  agent: string
  model: string
  sessionId: string
  workspaceId: string
  workspacePath: string
  startedAt: Date | null
  completedAt: Date | null
  durationMs: number | null
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  cacheWriteTokens: number
  costAmount: number | null
  currency: string
  costSource: string
  /** OpenRouter estimate and the USD-per-million rates behind it, kept beside `costAmount`. */
  priceAmount: number | null
  priceInput: number | null
  priceOutput: number | null
  priceCacheRead: number | null
  priceCacheWrite: number | null
  priceModel: string | null
  priceDetails?: AgentSessionPricePart[]
}

export type UsageExportRateLookup = (model: string) => ModelPricingRate | null

function priceColumns(
  rate: ModelPricingRate | null,
  tokens: { freshInput: number; output: number; cacheRead: number; cacheWrite: number }
) {
  const totalTokens = tokens.freshInput + tokens.output + tokens.cacheRead + tokens.cacheWrite
  // A turn with no token counts must not read as a free one.
  const priced = totalTokens > 0 ? rate : null
  return {
    priceAmount: priced ? totalPriceUsd([pricePart(priced.modelKey, tokens, priced)]) : null,
    priceInput: priced?.inputPerMillionUsd ?? null,
    priceOutput: priced?.outputPerMillionUsd ?? null,
    priceCacheRead: priced?.cacheReadPerMillionUsd ?? null,
    priceCacheWrite: priced?.cacheWritePerMillionUsd ?? null,
    priceModel: priced ? `${priced.provider}/${priced.modelKey}` : null
  }
}

function detailedPriceColumns(parts: AgentSessionPricePart[]) {
  const priced = parts.every((part) => part.rates?.provider === 'openrouter')
  const rates = priced && parts.length === 1 ? parts[0].rates : null
  const models = new Set(parts.map((part) => part.rates?.modelKey))
  const { cacheWrite1h, tokens } = parts[0]
  return {
    priceDetails: parts,
    priceAmount: priced ? totalPriceUsd(parts) : null,
    priceInput: rates?.input ?? null,
    priceOutput: rates?.output ?? null,
    priceCacheRead: rates?.cacheRead ?? null,
    priceCacheWrite: !rates
      ? null
      : cacheWrite1h === 0
        ? rates.cacheWrite
        : cacheWrite1h === tokens.cacheWrite
          ? (rates.cacheWrite1h ?? null)
          : null,
    priceModel: priced && models.size === 1 ? `openrouter/${parts[0].rates?.modelKey}` : null
  }
}

function finiteNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function toDate(value: unknown): Date | null {
  const ms = finiteNumber(value)
  return ms === null ? null : new Date(ms)
}

function tokenCount(value: unknown): number {
  return Math.max(0, Math.floor(finiteNumber(value) ?? 0))
}

function parseBody(payloadJson: string): Record<string, unknown> | null {
  try {
    const payload: unknown = JSON.parse(payloadJson)
    return isUsageRecord(payload) && isUsageRecord(payload.body) ? payload.body : null
  } catch {
    return null
  }
}

export function usageExportTurnSettled(source: UsageExportSourceRow, now: number): boolean {
  if (source.lifecycleState === 'running') {
    return false
  }
  const body = parseBody(source.payloadJson)
  const endedAt = finiteNumber(body?.completedAt)
  return endedAt === null || now - endedAt >= USAGE_EXPORT_SETTLE_MS
}

export function buildUsageExportRow(
  source: UsageExportSourceRow,
  host: string,
  lookupRate: UsageExportRateLookup
): UsageExportRow | null {
  const body = parseBody(source.payloadJson)
  const usage = isUsageRecord(body?.contextUsage) ? body.contextUsage : null
  const turnCost = isUsageRecord(usage?.turnCost) ? usage.turnCost : null
  if (!body || !turnCost) {
    return null
  }
  const tokens = isUsageRecord(turnCost.tokens) ? turnCost.tokens : {}
  const startedAt = finiteNumber(body.startedAt ?? body.requestedAt)
  const completedAt = finiteNumber(body.completedAt)
  // Most ACP agents state no duration of their own.
  const elapsedMs =
    startedAt === null || completedAt === null ? null : Math.max(0, completedAt - startedAt)
  const separator = source.workspaceId.indexOf('::')
  const model = typeof turnCost.model === 'string' ? turnCost.model : ''
  const details = turnCost.priceDetails
    ? AgentSessionPriceDetailsSchema.safeParse(turnCost.priceDetails)
    : undefined
  const counts = {
    freshInput: tokenCount(tokens.freshInput),
    output: tokenCount(tokens.output),
    cacheRead: tokenCount(tokens.cacheRead),
    cacheWrite: tokenCount(tokens.cacheWrite)
  }
  return {
    turnId: `${host}:${source.sessionId}:${source.epoch}:${source.itemId}`,
    revision: source.revision,
    host,
    agent: source.agent,
    model,
    sessionId: source.sessionId,
    workspaceId: source.workspaceId,
    workspacePath: separator === -1 ? '' : source.workspaceId.slice(separator + 2),
    startedAt: toDate(startedAt),
    completedAt: toDate(completedAt),
    durationMs: finiteNumber(body.durationMs) ?? elapsedMs,
    inputTokens: counts.freshInput,
    outputTokens: counts.output,
    cacheReadTokens: counts.cacheRead,
    cacheWriteTokens: counts.cacheWrite,
    costAmount: finiteNumber(turnCost.amount),
    currency: typeof turnCost.currency === 'string' ? turnCost.currency : 'USD',
    costSource: typeof turnCost.source === 'string' ? turnCost.source : '',
    ...(details?.success
      ? detailedPriceColumns(details.data)
      : priceColumns(details ? null : lookupRate(model), counts))
  }
}
