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

  constructor(
    sink: StructuredAgentSessionEventSink,
    private readonly model: () => string | undefined
  ) {
    this.costs.bindJournal(sink)
  }

  record(
    result: Record<string, unknown>,
    turnKey: string,
    at: number
  ): AgentSessionContextUsage | undefined {
    const model = this.model() ?? null
    const reported =
      typeof result.total_cost_usd === 'number'
        ? this.costs.recordCumulativeReported({
            turnKey,
            amount: result.total_cost_usd,
            currency: 'USD',
            capturedAt: at
          })
        : null
    const modelUsage = claudeRecord(result.modelUsage)
    const slices: PricedTokenSlice[] = []
    if (modelUsage) {
      const seenModels = new Map<string, NormalizedTurnTokens>()
      for (const [id, raw] of Object.entries(modelUsage)) {
        const current = normalizeTurnTokenUsage(raw)
        if (!current) {
          continue
        }
        seenModels.set(id, current)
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
      this.previousModels = seenModels
    } else {
      const tokens = normalizeTurnTokenUsage(result.usage)
      if (tokens) {
        slices.push({ model, tokens })
      }
    }
    return (
      this.costs.recordTurnTokens({ turnKey, slices, capturedAt: at, accumulateSteps: true }) ??
      reported ??
      undefined
    )
  }
}
