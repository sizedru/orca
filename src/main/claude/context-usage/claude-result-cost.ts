import type { AgentSessionContextUsage } from '../../../shared/agent-session/conversation-context/agent-session-context-usage'
import type { StructuredAgentSessionEventSink } from '../../native-chat/agent-session-wire/journal-ingress/structured-agent-session-event-sink'
import type { PricedTokenSlice } from '../../usage-pricing/acp-turn-usage-extractor'
import { SessionCostAccumulator } from '../../usage-pricing/session-cost-accumulator'
import {
  normalizeTurnTokenUsage,
  type NormalizedTurnTokens
} from '../../usage-pricing/token-usage-normalizer'
import { claudeRecord } from '../structured/journal/claude-structured-item-translation'

export class ClaudeResultCost {
  private readonly costs = new SessionCostAccumulator()
  private previousModels = new Map<string, NormalizedTurnTokens>()
  private needsReportedBaseline = false
  private needsModelBaseline = false

  constructor(
    sink: Pick<StructuredAgentSessionEventSink, 'initialSessionCost'>,
    private readonly model: () => string | undefined
  ) {
    this.costs.bindJournal(sink)
  }

  adoptKeptProcess(): void {
    this.needsReportedBaseline = true
    this.needsModelBaseline = true
  }

  record(
    result: Record<string, unknown>,
    turnKey: string | undefined,
    at: number
  ): AgentSessionContextUsage | undefined {
    const model = this.model() ?? null
    const amount = result.total_cost_usd
    const hasTotal = typeof amount === 'number' && Number.isFinite(amount) && amount >= 0
    const seedsReportedCost = hasTotal && this.needsReportedBaseline
    let reported: AgentSessionContextUsage | undefined
    if (seedsReportedCost) {
      this.needsReportedBaseline = false
      this.costs.seedReplayedProcessCost(amount)
      const cost = this.costs.currentSessionCost(at)
      reported = cost ? { cost } : undefined
    } else if (hasTotal && turnKey) {
      reported =
        this.costs.recordCumulativeReported({ turnKey, amount, currency: 'USD', capturedAt: at }) ??
        undefined
    }

    const modelUsage = claudeRecord(result.modelUsage)
    const slices: PricedTokenSlice[] = []
    if (modelUsage && (turnKey || this.needsModelBaseline)) {
      const seenModels = new Map<string, NormalizedTurnTokens>()
      for (const [id, raw] of Object.entries(modelUsage)) {
        const current = normalizeTurnTokenUsage(raw)
        if (!current) {
          continue
        }
        seenModels.set(id, current)
        if (this.needsModelBaseline) {
          continue
        }
        const previous = this.previousModels.get(id)
        const tokens = previous
          ? normalizeTurnTokenUsage({
              inputTokens: Math.max(0, current.freshInput - previous.freshInput),
              outputTokens: Math.max(0, current.output - previous.output),
              cachedReadTokens: Math.max(0, current.cacheRead - previous.cacheRead),
              cachedWriteTokens: Math.max(0, current.cacheWrite - previous.cacheWrite)
            })
          : current
        if (tokens) {
          const slice = { model: id, tokens }
          if (id === model) {
            slices.push(slice)
          } else {
            slices.unshift(slice)
          }
        }
      }
      if (seenModels.size > 0 || !this.needsModelBaseline) {
        this.previousModels = seenModels
        this.needsModelBaseline = false
      }
    } else if (turnKey && !seedsReportedCost) {
      const tokens = normalizeTurnTokenUsage(result.usage)
      if (tokens) {
        slices.push({ model, tokens })
      }
    }
    if (!turnKey) {
      return undefined
    }
    if (seedsReportedCost) {
      return reported
    }
    return (
      this.costs.recordTurnTokens({ turnKey, slices, capturedAt: at, accumulateSteps: true }) ??
      reported
    )
  }
}
