// Context facts replace their namesake on the open/newest turn; readers use the newest row carrying each part.

/** The API's accounting on one assistant response. */
export type AgentSessionTokenUsage = {
  inputTokens: number
  cacheCreationInputTokens: number
  cacheReadInputTokens: number
  outputTokens: number
}

/** Everything the model read on that request, which is what fills the window. */
export function contextTokensFromUsage(usage: AgentSessionTokenUsage): number {
  return usage.inputTokens + usage.cacheCreationInputTokens + usage.cacheReadInputTokens
}

/** Longest model id a fact records; a longer one is not a model id. */
export const MAX_CONTEXT_MODEL_ID_CHARS = 256
export const MAX_CONTEXT_CATEGORIES = 64
export const MAX_CONTEXT_CATEGORY_NAME_CHARS = 80

/** One row of the provider's breakdown, as it names and counts it. */
export type AgentSessionContextUsageCategory = {
  /** Display name as the provider renders it, e.g. `Messages`. */
  name: string
  tokens: number
  /** Listed for awareness but loaded on demand, so outside the used count. */
  deferred?: true
}

/** The provider's own `/context` answer. */
export type AgentSessionContextReport = {
  /** Model the report was measured for. */
  model: string
  usedTokens: number
  windowTokens: number
  /** The provider's rounding, unclamped: an over-limit session reads above 100. */
  percentage: number
  /** Where the provider compacts on its own, when auto-compaction is on. */
  autoCompactAtTokens?: number
  categories: AgentSessionContextUsageCategory[]
  capturedAt: number
}

/** The main thread's window. After a model change the writer holds estimates until a new one lands. */
export type AgentSessionContextWindow = {
  tokens: number
  capturedAt: number
}

/** How much of the window is in use, as last learned. */
export type AgentSessionContextUsed =
  | ({ kind: 'report' } & AgentSessionContextReport)
  /** The newest main-thread response, whatever its blocks: its input is the
   *  live context size. A subagent's measures its own window. */
  | { kind: 'estimate'; usage: AgentSessionTokenUsage; capturedAt: number }
  /** The provider states only the share of its window in use, e.g. Kiro. */
  | { kind: 'percentage'; percentage: number; capturedAt: number }
  /** Compaction, a conversation reset or a model change: unknown until a response or report restates it. */
  | { kind: 'unknown'; capturedAt: number }

export type AgentSessionCostSource = 'reported' | 'openrouter'

export type AgentSessionTurnTokens = {
  freshInput: number
  output: number
  cacheRead: number
  cacheWrite: number
}

export const MAX_TURN_PRICE_PARTS = 128

export type AgentSessionPricePart = {
  model: string
  tokens: AgentSessionTurnTokens
  cacheWrite5m: number
  cacheWrite1h: number
  webSearchRequests: number
  rates: {
    provider: string
    modelKey: string
    aboveTokens: number
    input: number
    output: number
    cacheRead: number
    cacheWrite: number
    cacheWrite1h?: number
    webSearchUsd?: number
  } | null
}

export type AgentSessionTurnCost = {
  amount: number | null
  currency: string
  source: AgentSessionCostSource
  model?: string
  tokens?: AgentSessionTurnTokens
  priceDetails?: AgentSessionPricePart[]
  /** Orca's two first-turn checks disagreed, so this price may be wrong. */
  check?: true
  capturedAt: number
}

/** Context facts on a turn row. An absent part says nothing. */
export type AgentSessionCost = {
  amount: number
  currency: string
  source?: AgentSessionCostSource
  /** OpenRouter-estimated portion in a mixed session alongside reported `amount`. */
  estimatedAmount?: number
  capturedAt: number
}

export type AgentSessionContextUsage = {
  /** Cumulative provider or estimated cost for the session, independent of the context window. */
  cost?: AgentSessionCost
  /** Cost and normalized token breakdown for this specific turn. */
  turnCost?: AgentSessionTurnCost
  window?: AgentSessionContextWindow
  used?: AgentSessionContextUsed
}

function sameContextUsed(
  left: AgentSessionContextUsed | undefined,
  right: AgentSessionContextUsed | undefined,
  includeCapturedAt: boolean
): boolean {
  if (left === right) {
    return true
  }
  if (
    !left ||
    !right ||
    left.kind !== right.kind ||
    (includeCapturedAt && left.capturedAt !== right.capturedAt)
  ) {
    return false
  }
  if (left.kind === 'unknown') {
    return true
  }
  if (left.kind === 'estimate' && right.kind === 'estimate') {
    return (
      left.usage.inputTokens === right.usage.inputTokens &&
      left.usage.cacheCreationInputTokens === right.usage.cacheCreationInputTokens &&
      left.usage.cacheReadInputTokens === right.usage.cacheReadInputTokens &&
      left.usage.outputTokens === right.usage.outputTokens
    )
  }
  if (left.kind === 'percentage' && right.kind === 'percentage') {
    return left.percentage === right.percentage
  }
  if (left.kind === 'report' && right.kind === 'report') {
    return (
      left.model === right.model &&
      left.usedTokens === right.usedTokens &&
      left.windowTokens === right.windowTokens &&
      left.percentage === right.percentage &&
      left.autoCompactAtTokens === right.autoCompactAtTokens &&
      left.categories.length === right.categories.length &&
      left.categories.every(
        (category, index) =>
          category.name === right.categories[index]?.name &&
          category.tokens === right.categories[index]?.tokens &&
          category.deferred === right.categories[index]?.deferred
      )
    )
  }
  return false
}

export function sameAgentSessionContextUsage(
  left: AgentSessionContextUsage | null | undefined,
  right: AgentSessionContextUsage | null | undefined
): boolean {
  if (left === right) {
    return true
  }
  if (!left || !right) {
    return false
  }
  return (
    left.window?.tokens === right.window?.tokens &&
    left.window?.capturedAt === right.window?.capturedAt &&
    sameContextUsed(left.used, right.used, true) &&
    sameCost(left.cost, right.cost) &&
    left.cost?.capturedAt === right.cost?.capturedAt &&
    sameTurnCost(left.turnCost, right.turnCost) &&
    left.turnCost?.capturedAt === right.turnCost?.capturedAt
  )
}

/** Compares context usage measurements ignoring capture timestamps, for throttle deduplication. */
export function sameAgentSessionContextUsageFacts(
  left: AgentSessionContextUsage | null | undefined,
  right: AgentSessionContextUsage | null | undefined
): boolean {
  if (left === right) {
    return true
  }
  if (!left || !right) {
    return false
  }
  return (
    left.window?.tokens === right.window?.tokens &&
    sameContextUsed(left.used, right.used, false) &&
    sameCost(left.cost, right.cost) &&
    sameTurnCost(left.turnCost, right.turnCost)
  )
}

function sameCost(left?: AgentSessionCost, right?: AgentSessionCost): boolean {
  if (left === right) {
    return true
  }
  if (!left || !right) {
    return false
  }
  return (
    left.amount === right.amount &&
    left.currency === right.currency &&
    (left.source ?? 'reported') === (right.source ?? 'reported') &&
    left.estimatedAmount === right.estimatedAmount
  )
}

function sameTurnCost(left?: AgentSessionTurnCost, right?: AgentSessionTurnCost): boolean {
  if (left === right) {
    return true
  }
  if (!left || !right) {
    return false
  }
  return (
    left.amount === right.amount &&
    left.currency === right.currency &&
    left.source === right.source &&
    left.model === right.model &&
    left.check === right.check &&
    left.tokens?.freshInput === right.tokens?.freshInput &&
    left.tokens?.output === right.tokens?.output &&
    left.tokens?.cacheRead === right.tokens?.cacheRead &&
    left.tokens?.cacheWrite === right.tokens?.cacheWrite &&
    (left.priceDetails === right.priceDetails ||
      JSON.stringify(left.priceDetails) === JSON.stringify(right.priceDetails))
  )
}
