import type {
  AgentSessionCost,
  AgentSessionTurnCost
} from '../agent-session/conversation-context/agent-session-context-usage'
import type { AgentSessionCompactionTokens } from '../agent-session/conversation-context/agent-session-compaction'
import type { StructuredAgentContextUsage } from '../agent-session/conversation-context/structured-agent-session-context-usage'

/** Reduce provider context breakdowns to the rows shown by the composer ring. */
export type NativeChatContextUsageSummary = {
  /** Null, with the window, when the provider states only a percentage. */
  usedTokens: number | null
  windowTokens: number | null
  percentage: number | null
  cost?: AgentSessionCost
  turnCost?: AgentSessionTurnCost
  estimated: boolean
  /** Largest first, as a share of the window; empty rows are dropped, and deferred rows sit outside the used total. */
  rows: readonly { name: string; tokens: number; percentage: number; deferred?: true }[]
}

/** Past this the window is nearly spent, so the ring turns red to say so. */
const CRITICAL_PERCENTAGE = 90

/** What a ring draws: its fill clamped to 0-100, the red state, and the token counts as shown. */
export function contextUsageRingReadout(usage: NativeChatContextUsageSummary): {
  filled: number
  critical: boolean
  /** Null when the provider states only a percentage. */
  tokens: { used: string; window: string } | null
} {
  const percentage = usage.percentage ?? 0
  return {
    filled: Math.min(Math.max(percentage, 0), 100),
    critical: percentage >= CRITICAL_PERCENTAGE,
    tokens:
      usage.usedTokens === null || usage.windowTokens === null
        ? null
        : {
            used: formatContextTokenCount(usage.usedTokens),
            window: formatContextTokenCount(usage.windowTokens)
          }
  }
}

function rowPercentage(tokens: number, windowTokens: number | null): number {
  return windowTokens !== null && windowTokens > 0
    ? Math.round((tokens / windowTokens) * 1000) / 10
    : 0
}

export function summarizeContextUsage(
  usage: StructuredAgentContextUsage
): NativeChatContextUsageSummary {
  return {
    ...(usage.cost ? { cost: usage.cost } : {}),
    ...(usage.turnCost ? { turnCost: usage.turnCost } : {}),
    usedTokens: usage.usedTokens,
    windowTokens: usage.windowTokens,
    percentage: usage.percentage,
    estimated: usage.estimated,
    rows: usage.categories
      .filter((row) => row.tokens > 0)
      .map((row) => ({
        name: row.name,
        tokens: row.tokens,
        percentage: rowPercentage(row.tokens, usage.windowTokens),
        ...(row.deferred === true ? { deferred: true as const } : {})
      }))
      .sort((left, right) => right.tokens - left.tokens)
  }
}

/** The CLI can repeat a category name, so a row's key counts which repeat it is. */
export function keyContextUsageRows(
  rows: NativeChatContextUsageSummary['rows']
): { key: string; row: NativeChatContextUsageSummary['rows'][number] }[] {
  const seen = new Map<string, number>()
  return rows.map((row) => {
    const repeat = seen.get(row.name) ?? 0
    seen.set(row.name, repeat + 1)
    return { key: `${repeat}:${row.name}`, row }
  })
}

function formatCurrencyAmount(rawAmount: number, currency: string, locale?: string): string {
  const amount = Number.isFinite(rawAmount) ? Math.max(0, rawAmount) : 0
  if (!/^[A-Z]{3}$/.test(currency)) {
    return `${roundCostAmount(amount)} ${currency}`
  }
  try {
    const currencyDigits = new Intl.NumberFormat(locale, {
      style: 'currency',
      currency
    }).resolvedOptions().maximumFractionDigits
    return new Intl.NumberFormat(locale, {
      style: 'currency',
      currency,
      maximumFractionDigits: Math.max(currencyDigits ?? 2, amount < 1 ? 4 : 2)
    }).format(amount)
  } catch {
    return `${roundCostAmount(amount)} ${currency}`
  }
}

/** `$1.23`, `$0.0327 (OR)`, or `$0.566 (+$0.134 (OR))` for mixed reported + estimated sessions.
 * Keeps the currency's own minor digits (KWD shows 3), widened to 4 for amounts under 1. */
export function formatSessionCost(cost: AgentSessionCost, locale?: string): string {
  const estimated =
    typeof cost.estimatedAmount === 'number' &&
    Number.isFinite(cost.estimatedAmount) &&
    cost.estimatedAmount > 0
      ? cost.estimatedAmount
      : 0
  if (cost.source === 'openrouter') {
    return `${formatCurrencyAmount(cost.amount, cost.currency, locale)} (OR)`
  }
  if (estimated > 0) {
    const estText = `${formatCurrencyAmount(estimated, 'USD', locale)} (OR)`
    return cost.amount > 0
      ? `${formatCurrencyAmount(cost.amount, cost.currency, locale)} (+${estText})`
      : estText
  }
  return formatCurrencyAmount(cost.amount, cost.currency, locale)
}

export function formatTurnCost(turnCost: AgentSessionTurnCost, locale?: string): string {
  if (turnCost.amount === null) {
    return '—'
  }
  const formatted = formatCurrencyAmount(turnCost.amount, turnCost.currency, locale)
  return turnCost.source === 'openrouter' ? `${formatted} (OR)` : formatted
}

/** Rounds to micro-units so a raw float never leaks into the label (`0.30000000000000004`). */
function roundCostAmount(amount: number): string {
  return String(Math.round(amount * 1e6) / 1e6)
}

/** `18.6k`, `981.4k`, `1M`: capital M, since a lowercase one reads as minutes. */
export function formatContextTokenCount(tokens: number): string {
  const safe = Math.max(0, tokens)
  // Compared after rounding, so 999,960 reads `1M` rather than `1000k`.
  if (Math.round(safe / 100) >= 10_000) {
    return `${trimZero((safe / 1_000_000).toFixed(1))}M`
  }
  if (safe >= 1_000) {
    return `${trimZero((safe / 1_000).toFixed(1))}k`
  }
  return String(Math.round(safe))
}

function trimZero(value: string): string {
  return value.endsWith('.0') ? value.slice(0, -2) : value
}

/** Which sizes line a compaction row shows, with its formatted values; null when none was reported. */
export function nativeChatCompactionSizes({
  tokensBefore,
  tokensAfter
}: AgentSessionCompactionTokens): {
  copy: 'tokens' | 'tokensBefore' | 'tokensAfter'
  values: { before?: string; after?: string }
} | null {
  const before = tokensBefore ? formatContextTokenCount(tokensBefore) : undefined
  const after = tokensAfter ? formatContextTokenCount(tokensAfter) : undefined
  const copy = before ? (after ? 'tokens' : 'tokensBefore') : after ? 'tokensAfter' : null
  return copy ? { copy, values: { before, after } } : null
}
