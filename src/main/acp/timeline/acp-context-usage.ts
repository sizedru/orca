import {
  sameAgentSessionContextUsageFacts,
  type AgentSessionContextUsage,
  type AgentSessionContextUsed
} from '../../../shared/agent-session/conversation-context/agent-session-context-usage'
import type {
  ProviderTimelineEvent,
  ProviderTimelineJoin
} from '../../native-chat/agent-session-timeline/provider-timeline-event'

import type { AcpDialect, AcpDialectNotification } from '../acp-dialects/acp-dialect'
import { AgentSessionCostSchema } from '../../../shared/agent-session/conversation-context/agent-session-context-usage-schema'
import { BoundedMap } from '../../../shared/collections/bounded-map'
import {
  extractAcpPromptResultSlices,
  extractAcpUsageUpdateMeta,
  extractGrokTurnCompletedSlices,
  type PricedTokenSlice
} from '../../usage-pricing/acp-turn-usage-extractor'
import { resolveModelPricingRate } from '../../usage-pricing/models-dev-catalog-service'
import { SessionCostAccumulator } from '../../usage-pricing/session-cost-accumulator'
import type {
  PromptResponse,
  SessionUpdate,
  UsageUpdate
} from '../generated/acp-protocol.generated'

export class AcpContextTimeline {
  loading = false
  private window?: { tokens: number; capturedAt: number }
  private replayed?: { usage: AgentSessionContextUsage; join: ProviderTimelineJoin }
  private lastEmitted?: { turn: string | undefined; usage: AgentSessionContextUsage }
  private responded = false
  private reportsUsed = false
  private readonly costs = new SessionCostAccumulator()
  private readonly turnFallback = new BoundedMap<string, PricedTokenSlice[]>({ maxEntries: 64 })
  private readonly modelHints = new BoundedMap<string, string>({ maxEntries: 64 })
  private lastTurn?: string
  private model: () => string | undefined = () => undefined

  bindCost(
    sink: Parameters<SessionCostAccumulator['bindJournal']>[0],
    model?: () => string | undefined
  ): void {
    this.model = model ?? this.model
    this.costs.bindJournal(sink)
  }

  complete(turn: string): void {
    this.lastEmitted = undefined
    this.lastTurn = turn
    this.turnFallback.delete(turn)
    this.modelHints.delete(turn)
  }

  collectCompletion(params: unknown, turn: string): void {
    const update =
      params && typeof params === 'object' && 'update' in params ? params.update : undefined
    const slices = extractGrokTurnCompletedSlices(update, this.turnModel(turn))
    if (slices.length > 0) {
      this.turnFallback.set(turn, slices)
    }
  }

  private turnModel(turn?: string): string | null {
    return (turn ? this.modelHints.get(turn) : undefined) ?? this.model() ?? null
  }

  recordUpdate(
    update: UsageUpdate,
    at: number,
    join: ProviderTimelineJoin
  ): ProviderTimelineEvent[] {
    const usage = acpWindowUsage(update, at)
    const turn = join.turn ?? this.lastTurn
    const meta = extractAcpUsageUpdateMeta(update._meta, this.model() ?? null)
    if (turn && meta.modelHint) {
      this.modelHints.set(turn, meta.modelHint)
    }
    const wireCost = readReportedCost(update, at)
    if (wireCost) {
      this.costs.continueSavedTotal(wireCost.amount)
    }
    const reported = wireCost
      ? this.costs.recordCumulativeReported({
          ...wireCost,
          turnKey: turn
        })
      : null
    if (turn && meta.slices.length > 0 && !meta.accumulateSteps) {
      this.turnFallback.set(turn, meta.slices)
    }
    const priced = meta.accumulateSteps
      ? this.costs.recordTurnTokens({
          turnKey: turn,
          slices: meta.slices,
          accumulateSteps: true,
          capturedAt: at
        })
      : null
    return this.update({ ...usage, ...reported, ...priced }, { ...join, ...(turn ? { turn } : {}) })
  }

  beginLoad(hasPrompt = false): void {
    if (hasPrompt || this.loading) {
      throw new Error('ACP load overlaps a prompt or load')
    }
    this.loading = true
    this.replayed = undefined
  }

  finishLoad(): ProviderTimelineEvent[] {
    if (!this.loading) {
      return []
    }
    this.loading = false
    const replayed = this.replayed
    this.replayed = undefined
    this.lastEmitted = undefined
    return replayed ? this.update(replayed.usage, replayed.join) : []
  }

  models(
    models: unknown,
    at: number,
    dialect: AcpDialect,
    join: ProviderTimelineJoin
  ): ProviderTimelineEvent[] {
    const tokens = dialect.contextWindow?.(models)
    return tokens === undefined ? [] : this.update({ window: { tokens, capturedAt: at } }, join)
  }

  promptResult(
    response: PromptResponse,
    at: number,
    dialect: AcpDialect,
    thread: string,
    turn: string | undefined
  ): ProviderTimelineEvent[] {
    if (!turn) {
      return []
    }
    const usage = dialect.promptUsage?.(response._meta, at)
    this.reportsUsed ||= usage?.used !== undefined
    const model = this.turnModel(turn)
    const slices = extractAcpPromptResultSlices(response, model)
    const counts = slices.length > 0 ? slices : this.turnFallback.get(turn)
    const price =
      counts &&
      this.costs.recordTurnTokens({
        turnKey: turn,
        slices: counts,
        capturedAt: at
      })
    const tokens =
      counts && !this.window
        ? resolveModelPricingRate(model ?? counts.at(-1)?.model)?.contextWindowTokens
        : null
    return this.live(
      usage || price || tokens
        ? { ...usage, ...price, ...(tokens ? { window: { tokens, capturedAt: at } } : {}) }
        : undefined,
      dialect,
      { thread, turn }
    )
  }

  notification(
    extension: Pick<
      Extract<AcpDialectNotification, { disposition: 'map' }>,
      'usage' | 'responded' | 'billedUsed'
    >,
    dialect: AcpDialect,
    join: ProviderTimelineJoin,
    compacting: boolean
  ): ProviderTimelineEvent[] {
    const { usage } = extension
    this.responded ||= extension.responded === true
    this.reportsUsed ||= usage?.used !== undefined
    if (compacting && dialect.compactionUsageIsStale) {
      return this.update(windowUsage(usage), join)
    }
    const used = usage?.used ?? (this.reportsUsed ? undefined : extension.billedUsed)
    return this.live(used ? { ...usage, used } : usage, dialect, join)
  }

  private live(
    usage: AgentSessionContextUsage | undefined,
    dialect: AcpDialect,
    join: ProviderTimelineJoin
  ): ProviderTimelineEvent[] {
    // Only the used count is a seed before the first response; window changes still apply.
    const seed = dialect.usageAwaitsResponse && !this.responded
    if (seed && !usage?.cost && !usage?.turnCost) {
      return this.update(windowUsage(usage), join)
    }
    return this.update(seed ? { ...usage, used: undefined } : usage, join)
  }

  update(
    usage: AgentSessionContextUsage | undefined,
    join: ProviderTimelineJoin
  ): ProviderTimelineEvent[] {
    if (!usage) {
      return []
    }
    const validWindow = usage.window && usage.window.tokens > 0 ? usage.window : undefined
    this.window = validWindow ?? this.window
    const merged: AgentSessionContextUsage = {
      ...(usage.cost ? { cost: usage.cost } : {}),
      ...(usage.turnCost ? { turnCost: usage.turnCost } : {}),
      ...(usage.used ? { used: usage.used } : {}),
      ...(this.window ? { window: this.window } : {})
    }
    if (!merged.used && !merged.window && !merged.cost && !merged.turnCost) {
      return []
    }
    if (
      this.lastEmitted &&
      this.lastEmitted.turn === join.turn &&
      sameAgentSessionContextUsageFacts(this.lastEmitted.usage, merged)
    ) {
      return []
    }
    this.lastEmitted = { turn: join.turn, usage: merged }
    return [{ type: 'context.usage', usage: merged, join }]
  }

  /** Retain only context-window information from replayed history. */
  history(
    update: SessionUpdate | undefined,
    usage: AgentSessionContextUsage | undefined,
    at: number,
    join: ProviderTimelineJoin
  ): ProviderTimelineEvent[] {
    let windowUpdate: AgentSessionContextUsage | undefined
    if (update?.sessionUpdate === 'usage_update') {
      const reported = readReportedCost(update, at)
      if (reported) {
        this.costs.seedReplayedProcessCost(reported.amount, reported.currency)
      }
      const cost = reported && this.costs.currentSessionCost(at)
      windowUpdate = { ...acpWindowUsage(update, at), ...(cost ? { cost } : {}) }
    }
    const next = usage && windowUpdate ? { ...usage, ...windowUpdate } : (windowUpdate ?? usage)
    if (!next) {
      return []
    }
    const validWindow = next.window && next.window.tokens > 0 ? next.window : undefined
    this.window = validWindow ?? this.window
    const sanitized: AgentSessionContextUsage = {
      ...(next.cost ? { cost: next.cost } : {}),
      ...(next.used ? { used: next.used } : {}),
      ...(this.window ? { window: this.window } : {})
    }
    if (!sanitized.used && !sanitized.window && !sanitized.cost) {
      return []
    }
    if (this.loading) {
      // Coalesce replayed readings in memory so long session/load streams never overflow the sink or clobber live state on abort.
      this.replayed = {
        usage: {
          ...this.replayed?.usage,
          ...sanitized,
          ...(this.window ? { window: this.window } : {})
        },
        join
      }
      return []
    }
    if (sanitized.used?.kind === 'percentage' && !sanitized.window) {
      return []
    }
    return this.update(sanitized, join)
  }
}

function readReportedCost(update: UsageUpdate, at: number) {
  const parsed = AgentSessionCostSchema.safeParse({ ...update.cost, capturedAt: at })
  return parsed.success && parsed.data.amount > 0 ? parsed.data : null
}

export function acpWindowUsage(update: UsageUpdate, at: number): AgentSessionContextUsage {
  return {
    ...(update.size > 0 ? { window: { tokens: update.size, capturedAt: at } } : {}),
    used: acpUsedEstimate(update.used, at)
  }
}

export function acpUsedEstimate(tokens: number, at: number): AgentSessionContextUsed {
  return {
    kind: 'estimate',
    capturedAt: at,
    usage: {
      inputTokens: tokens,
      cacheReadInputTokens: 0,
      cacheCreationInputTokens: 0,
      outputTokens: 0
    }
  }
}

function windowUsage(
  usage: AgentSessionContextUsage | undefined
): AgentSessionContextUsage | undefined {
  return usage?.window ? { window: usage.window } : undefined
}

/** The usage_update case of acpSessionUpdate, kept here to leave that switch under its line budget. */
export function acpUsageUpdateEvents(
  context: { usage?: AcpContextTimeline; dialect: AcpDialect },
  update: UsageUpdate,
  at: number,
  join: { join: ProviderTimelineJoin }
): ProviderTimelineEvent[] {
  return context.usage
    ? context.usage.recordUpdate(update, at, join.join)
    : [{ type: 'context.usage', usage: acpWindowUsage(update, at), ...join }]
}
