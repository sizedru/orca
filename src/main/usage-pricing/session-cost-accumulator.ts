import type { StructuredAgentSessionEventSink } from '../native-chat/agent-session-wire/journal-ingress/structured-agent-session-event-sink'
import { BoundedMap } from '../../shared/collections/bounded-map'
import {
  MAX_CONTEXT_MODEL_ID_CHARS,
  MAX_TURN_PRICE_PARTS,
  type AgentSessionCost,
  type AgentSessionPricePart,
  type AgentSessionTurnCost,
  type AgentSessionTurnTokens
} from '../../shared/agent-session/conversation-context/agent-session-context-usage'
import { mergePriceParts, pricePart, totalPriceUsd, type BillingSlice } from './turn-price-details'
import { resolveModelPricingRate } from './models-dev-catalog-service'
import { sumNormalizedTurnTokens, type NormalizedTurnTokens } from './token-usage-normalizer'

type TurnCostState = {
  reportedAmount: number
  estimatedUsd: number
  currency: string
  model?: string
  priceDetails?: AgentSessionPricePart[]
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
    slices: readonly BillingSlice[]
    capturePrices?: boolean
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

    const state = input.turnKey ? this.getOrCreateTurn(input.turnKey, 'USD') : undefined
    const parts = input.slices.map((slice) => {
      const model = sanitizeModelId(slice.model)
      return pricePart(model ?? 'unknown', slice.tokens, resolveModelPricingRate(model), slice)
    })
    let turnCost: AgentSessionTurnCost | undefined
    if (state) {
      state.tokens =
        input.accumulateSteps && state.tokens
          ? (sumNormalizedTurnTokens([state.tokens, summed]) ?? summed)
          : summed
      if (primaryModel) {
        state.model = primaryModel
      }
      if (input.capturePrices) {
        state.priceDetails = mergePriceParts(
          input.accumulateSteps ? (state.priceDetails ?? []) : [],
          parts
        )
      }
      if (state.reportedAmount === 0) {
        const prior = state.estimatedUsd
        const estimate = totalPriceUsd(state.priceDetails ?? parts) ?? 0
        state.estimatedUsd =
          input.accumulateSteps && !state.priceDetails ? roundCost(prior + estimate) : estimate
        this.processEstimatedUsd = roundCost(this.processEstimatedUsd - prior + state.estimatedUsd)
      }
      turnCost = this.buildTurnCost(state, input.capturedAt)
    } else {
      this.processEstimatedUsd = roundCost(this.processEstimatedUsd + (totalPriceUsd(parts) ?? 0))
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
    const priceDetails =
      state.priceDetails && state.priceDetails.length <= MAX_TURN_PRICE_PARTS
        ? state.priceDetails
        : undefined
    if (state.reportedAmount > 0) {
      return {
        amount: state.reportedAmount,
        currency: state.currency,
        source: 'reported',
        ...(priceDetails ? { priceDetails } : {}),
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
        ...(priceDetails ? { priceDetails } : {}),
        ...(state.model ? { model: state.model } : {}),
        ...(tokens ? { tokens } : {}),
        capturedAt
      }
    }
    return undefined
  }
}
