import type { StructuredAgentSessionEventSink } from '../native-chat/agent-session-wire/journal-ingress/structured-agent-session-event-sink'
import { BoundedMap } from '../../shared/collections/bounded-map'
import {
  MAX_CONTEXT_MODEL_ID_CHARS,
  type AgentSessionCost,
  type AgentSessionTurnCost,
  type AgentSessionTurnTokens
} from '../../shared/agent-session/conversation-context/agent-session-context-usage'
import { estimateTurnCostFromCatalog } from './models-dev-catalog-service'
import { sumNormalizedTurnTokens, type NormalizedTurnTokens } from './token-usage-normalizer'

type TurnCostState = {
  reportedAmount: number
  estimatedUsd: number
  currency: string
  model?: string
  tokens?: NormalizedTurnTokens
}

function sanitizeModelId(model: string | null | undefined): string | undefined {
  const trimmed = model?.trim()
  return trimmed && trimmed.length <= MAX_CONTEXT_MODEL_ID_CHARS ? trimmed : undefined
}

function toTurnTokens(
  tokens: NormalizedTurnTokens | undefined
): AgentSessionTurnTokens | undefined {
  return tokens
    ? {
        freshInput: tokens.freshInput,
        output: tokens.output,
        cacheRead: tokens.cacheRead,
        cacheWrite: tokens.cacheWrite
      }
    : undefined
}

function roundCost(value: number): number {
  return Math.round(Math.max(0, value) * 1e9) / 1e9
}

export class SessionCostAccumulator {
  private baselineReportedAmount = 0
  private baselineEstimatedUsd = 0
  private cumulativeReported = 0
  private processReportedAmount = 0
  private processEstimatedUsd = 0
  private readInitialCost?: StructuredAgentSessionEventSink['initialSessionCost']
  private registeredSeed = false
  private currency = 'USD'
  private readonly turns = new BoundedMap<string, TurnCostState>({ maxEntries: 64 })

  bindJournal(sink: Pick<StructuredAgentSessionEventSink, 'initialSessionCost'>): void {
    this.readInitialCost = sink.initialSessionCost
  }

  private loadInitialCost(): void {
    if (this.registeredSeed) {
      return
    }
    const prior = this.readInitialCost?.()
    if (prior === undefined) {
      return
    }
    this.registeredSeed = true
    if (prior?.source === 'openrouter') {
      this.baselineEstimatedUsd = prior.amount
    } else if (prior) {
      if (this.processReportedAmount === 0 && this.cumulativeReported === 0) {
        this.currency = prior.currency
      }
      this.baselineReportedAmount = Math.max(this.baselineReportedAmount, prior.amount)
      this.baselineEstimatedUsd = prior.estimatedAmount ?? 0
    }
  }

  seedReplayedProcessCost(cumAmount: number, currency = 'USD'): void {
    if (!Number.isFinite(cumAmount) || cumAmount <= 0) {
      return
    }
    this.currency = currency
    this.cumulativeReported = Math.max(this.cumulativeReported, cumAmount)
    this.baselineReportedAmount = Math.max(this.baselineReportedAmount, cumAmount)
  }

  /** An agent that resumes its own running total without replaying it continues from the saved spend. */
  continueSavedTotal(amount: number): void {
    if (this.registeredSeed || this.cumulativeReported > 0) {
      return
    }
    this.loadInitialCost()
    if (amount >= this.baselineReportedAmount) {
      this.cumulativeReported = this.baselineReportedAmount
    }
  }

  /** A process's first running total: spend already counted elsewhere, so only later reports add. */
  adoptProcessTotal(amount: number, currency = 'USD'): void {
    if (Number.isFinite(amount) && amount >= 0) {
      this.currency = currency
      this.cumulativeReported = amount
    }
  }

  /** The provider's running total started over (Claude's /clear), so the next report is all new. */
  restartCumulativeReported(): void {
    this.cumulativeReported = 0
  }

  recordCumulativeReported(input: {
    turnKey?: string
    amount: number
    currency: string
    capturedAt: number
  }): { cost: AgentSessionCost; turnCost?: AgentSessionTurnCost } | null {
    if (!Number.isFinite(input.amount) || input.amount <= 0) {
      return null
    }
    this.currency = input.currency
    const delta = input.amount - this.cumulativeReported
    if (delta <= 0) {
      return null
    }
    this.cumulativeReported = input.amount
    return this.recordReportedDelta({ ...input, amount: delta })
  }

  private recordReportedDelta(input: {
    turnKey?: string
    amount: number
    currency: string
    capturedAt: number
  }): { cost: AgentSessionCost; turnCost?: AgentSessionTurnCost } | null {
    if (!Number.isFinite(input.amount) || input.amount <= 0) {
      return null
    }
    this.currency = input.currency
    this.processReportedAmount += input.amount

    let turnCost: AgentSessionTurnCost | undefined
    if (input.turnKey) {
      const state = this.getOrCreateTurn(input.turnKey, input.currency)
      if (state.estimatedUsd > 0) {
        this.processEstimatedUsd = Math.max(0, this.processEstimatedUsd - state.estimatedUsd)
        state.estimatedUsd = 0
      }
      state.reportedAmount = roundCost(state.reportedAmount + input.amount)
      state.currency = input.currency
      if (state.reportedAmount > 0) {
        turnCost = this.buildTurnCost(state, input.capturedAt)
      }
    }

    const cost = this.currentSessionCost(input.capturedAt)
    return cost ? { cost, ...(turnCost ? { turnCost } : {}) } : null
  }

  recordTurnTokens(input: {
    turnKey?: string
    slices: readonly { model: string | null | undefined; tokens: NormalizedTurnTokens }[]
    capturedAt: number
    accumulateSteps?: boolean
  }): { cost?: AgentSessionCost; turnCost?: AgentSessionTurnCost } | null {
    if (input.slices.length === 0) {
      return null
    }
    const validTokens = input.slices.map((s) => s.tokens)
    const summed = sumNormalizedTurnTokens(validTokens)
    if (!summed) {
      return null
    }
    const primaryModel = sanitizeModelId(
      input.slices.findLast((slice) => sanitizeModelId(slice.model))?.model
    )

    const key = input.turnKey
    const existing = key ? this.turns.get(key) : undefined
    if (existing && existing.reportedAmount > 0) {
      if (primaryModel) {
        existing.model = primaryModel
      }
      existing.tokens =
        input.accumulateSteps && existing.tokens
          ? (sumNormalizedTurnTokens([existing.tokens, summed]) ?? summed)
          : summed
      const cost = this.currentSessionCost(input.capturedAt)
      const turnCost = this.buildTurnCost(existing, input.capturedAt)
      return cost ? { cost, ...(turnCost ? { turnCost } : {}) } : null
    }

    let estimatedSliceUsd = 0
    let allPriced = true
    for (const slice of input.slices) {
      const est = estimateTurnCostFromCatalog(slice.model, slice.tokens)
      if (est) {
        estimatedSliceUsd += est.costUsd
      } else {
        allPriced = false
      }
    }
    estimatedSliceUsd = allPriced ? roundCost(estimatedSliceUsd) : 0

    let turnCost: AgentSessionTurnCost | undefined
    if (key) {
      const state = this.getOrCreateTurn(key, 'USD')
      if (input.accumulateSteps) {
        this.processEstimatedUsd = roundCost(this.processEstimatedUsd + estimatedSliceUsd)
        state.estimatedUsd = roundCost(state.estimatedUsd + estimatedSliceUsd)
        state.tokens = state.tokens
          ? (sumNormalizedTurnTokens([state.tokens, summed]) ?? summed)
          : summed
      } else {
        this.processEstimatedUsd = roundCost(
          Math.max(0, this.processEstimatedUsd - state.estimatedUsd) + estimatedSliceUsd
        )
        state.estimatedUsd = estimatedSliceUsd
        state.tokens = summed
      }
      if (primaryModel) {
        state.model = primaryModel
      }
      turnCost = this.buildTurnCost(state, input.capturedAt)
    } else {
      this.processEstimatedUsd = roundCost(this.processEstimatedUsd + estimatedSliceUsd)
    }

    const cost = this.currentSessionCost(input.capturedAt)
    return { ...(cost ? { cost } : {}), ...(turnCost ? { turnCost } : {}) }
  }

  currentSessionCost(capturedAt: number): AgentSessionCost | null {
    this.loadInitialCost()
    const totalReported = roundCost(this.baselineReportedAmount + this.processReportedAmount)
    const totalEstimated = roundCost(this.baselineEstimatedUsd + this.processEstimatedUsd)

    if (totalReported > 0 && totalEstimated > 0) {
      return {
        amount: totalReported,
        currency: this.currency,
        source: 'reported',
        estimatedAmount: totalEstimated,
        capturedAt
      }
    }
    if (totalReported > 0) {
      return {
        amount: totalReported,
        currency: this.currency,
        source: 'reported',
        capturedAt
      }
    }
    if (totalEstimated > 0) {
      return {
        amount: totalEstimated,
        currency: 'USD',
        source: 'openrouter',
        capturedAt
      }
    }
    return null
  }

  private getOrCreateTurn(turnKey: string, currency: string): TurnCostState {
    let state = this.turns.get(turnKey)
    if (!state) {
      state = { reportedAmount: 0, estimatedUsd: 0, currency }
      this.turns.set(turnKey, state)
    }
    return state
  }

  private buildTurnCost(
    state: TurnCostState,
    capturedAt: number
  ): AgentSessionTurnCost | undefined {
    const tokens = toTurnTokens(state.tokens)
    if (state.reportedAmount > 0) {
      return {
        amount: state.reportedAmount,
        currency: state.currency,
        source: 'reported',
        ...(state.model ? { model: state.model } : {}),
        ...(tokens ? { tokens } : {}),
        capturedAt
      }
    }
    if (tokens) {
      return {
        amount: state.estimatedUsd > 0 ? state.estimatedUsd : null,
        currency: 'USD',
        source: 'openrouter',
        ...(state.model ? { model: state.model } : {}),
        ...(tokens ? { tokens } : {}),
        capturedAt
      }
    }
    return undefined
  }
}
