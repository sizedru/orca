import {
  resolveCodexUsageDelta,
  type CodexUsageRawUsage
} from '../../../codex-usage/codex-usage-token-delta'
import { SessionCostAccumulator } from '../../../usage-pricing/session-cost-accumulator'

import { readRecord } from '../../app-server/codex-item-field-readers'
import type { StructuredAgentSessionEventSink } from '../../../native-chat/agent-session-wire/journal-ingress/structured-agent-session-event-sink'

function positiveCount(value: unknown): number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : 0
}

function readCodexBillingTokens(value: unknown): CodexUsageRawUsage | null {
  const counts = readRecord(value)
  if (positiveCount(counts.totalTokens) === 0) {
    return null
  }
  return {
    totalTokens: positiveCount(counts.totalTokens),
    inputTokens: positiveCount(counts.inputTokens),
    outputTokens: positiveCount(counts.outputTokens),
    cachedInputTokens: positiveCount(counts.cachedInputTokens),
    cacheWriteInputTokens: positiveCount(counts.cacheWriteInputTokens),
    reasoningOutputTokens: positiveCount(counts.reasoningOutputTokens)
  }
}

export class CodexTurnCost {
  private readonly costs = new SessionCostAccumulator()
  private previousTotals: CodexUsageRawUsage | null = null

  constructor(
    sink: Pick<StructuredAgentSessionEventSink, 'initialSessionCost'>,
    private readonly model: () => string | undefined
  ) {
    this.costs.bindJournal(sink)
  }

  record(params: unknown, turnKey: string | null, capturedAt: number) {
    const usage = readRecord(readRecord(params).tokenUsage)
    const total = readCodexBillingTokens(usage.total)
    const last = readCodexBillingTokens(usage.last)
    if (!total) {
      return null
    }
    const previous = this.previousTotals
    if (!turnKey) {
      this.previousTotals = total
      return null
    }
    const resolved = resolveCodexUsageDelta(total, last, previous)
    if (resolved?.nextTotals) {
      this.previousTotals = resolved.nextTotals
    }
    // An unseeded cumulative report cannot attribute spend without the last request.
    if (resolved?.kind !== 'event' || (!previous && !last)) {
      return null
    }
    const {
      inputTokens,
      outputTokens,
      cachedInputTokens,
      cacheWriteInputTokens = 0,
      reasoningOutputTokens
    } = resolved.delta
    // Codex input includes reads and writes. Reasoning is already included in output.
    const cacheRead = Math.min(inputTokens, cachedInputTokens)
    const cacheWrite = Math.min(inputTokens - cacheRead, cacheWriteInputTokens)
    const tokens = {
      freshInput: inputTokens - cacheRead - cacheWrite,
      cacheRead,
      cacheWrite,
      output: outputTokens,
      thought: reasoningOutputTokens,
      totalTokens: inputTokens + outputTokens
    }
    return this.costs.recordTurnTokens({
      turnKey,
      slices: [{ model: this.model(), tokens, requestInput: last ? inputTokens : undefined }],
      capturedAt,
      accumulateSteps: true,
      capturePrices: true
    })
  }
}
