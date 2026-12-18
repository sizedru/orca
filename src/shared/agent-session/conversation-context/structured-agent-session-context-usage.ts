// Turn rows persist context facts across restart; writes target open/newest turns and replace their namesake, so newest facts win.

import {
  contextTokensFromUsage,
  type AgentSessionContextUsage,
  type AgentSessionCost,
  type AgentSessionTurnCost,
  type AgentSessionContextUsageCategory,
  type AgentSessionContextUsed,
  type AgentSessionContextWindow
} from './agent-session-context-usage'
import type { AgentJournalRenderItem } from '../journal/agent-session-journal-types'
import type { AgentSessionOptionsResult } from '../options/protocol/agent-session-options-result'
import { readAgentJournalTurn } from '../lifecycle/records/agent-session-turn-record'
import {
  isAgentSessionContextClear,
  latestAgentSessionContextClearSequence
} from './agent-session-context-clear'

export type StructuredAgentContextUsage = {
  /** Null, with the window, when the provider states only a percentage. */
  usedTokens: number | null
  windowTokens: number | null
  /** Rounded and unclamped, so an over-limit session reads above 100. */
  percentage: number | null
  cost?: AgentSessionCost
  turnCost?: AgentSessionTurnCost
  /** True when the count comes from the last response rather than a report. */
  estimated: boolean
  /** The provider's breakdown; empty for an estimate. */
  categories: readonly AgentSessionContextUsageCategory[]
}

type ContextFactSource = Pick<AgentJournalRenderItem, 'sequence' | 'body'>

/** Resolve each newest fact independently in any iteration order; missing parts stay absent. */
export function latestStructuredAgentContextFacts(
  items: Iterable<ContextFactSource>,
  minimumSequence = 0
): AgentSessionContextUsage {
  let used: { sequence: number; fact: AgentSessionContextUsed } | null = null
  let window: { sequence: number; fact: AgentSessionContextWindow } | null = null
  let cost: { sequence: number; fact: AgentSessionCost } | null = null
  let turnCost: { sequence: number; fact: AgentSessionTurnCost } | null = null
  for (const item of items) {
    if (isAgentSessionContextClear(item.body) && item.sequence > minimumSequence) {
      minimumSequence = item.sequence
      if (cost && cost.sequence <= minimumSequence) {
        cost = null
      }
      if (turnCost && turnCost.sequence <= minimumSequence) {
        turnCost = null
      }
      if (used && used.sequence <= minimumSequence) {
        used = null
      }
      if (window && window.sequence <= minimumSequence) {
        window = null
      }
    }
    if (item.sequence <= minimumSequence) {
      continue
    }
    const facts = readAgentJournalTurn(item.body)?.contextUsage
    if (facts?.cost && (cost === null || item.sequence >= cost.sequence)) {
      cost = { sequence: item.sequence, fact: facts.cost }
    }
    if (facts?.turnCost && (turnCost === null || item.sequence >= turnCost.sequence)) {
      turnCost = { sequence: item.sequence, fact: facts.turnCost }
    }
    if (facts?.used && (used === null || item.sequence >= used.sequence)) {
      used = { sequence: item.sequence, fact: facts.used }
    }
    if (facts?.window && (window === null || item.sequence >= window.sequence)) {
      window = { sequence: item.sequence, fact: facts.window }
    }
  }
  return {
    ...(used ? { used: used.fact } : {}),
    ...(window ? { window: window.fact } : {}),
    ...(cost ? { cost: cost.fact } : {}),
    ...(turnCost ? { turnCost: turnCost.fact } : {})
  }
}

/** Loaded rows reach the live head and outrank wholeJournal; use the host answer only for missing parts from older rows. */
export function selectStructuredAgentContextUsage(
  items: readonly AgentJournalRenderItem[],
  wholeJournal?: AgentSessionContextUsage,
  minimumSequence = 0,
  live?: AgentSessionContextUsage | null
): StructuredAgentContextUsage | null {
  const clearedSequence = latestAgentSessionContextClearSequence(items)
  const loaded = latestStructuredAgentContextFacts(
    items,
    Math.max(minimumSequence, clearedSequence)
  )
  const fallback = clearedSequence > minimumSequence ? undefined : wholeJournal
  const persisted = { ...fallback, ...loaded }
  return summarizeStructuredAgentContextFacts(mergeLiveContextUsage(persisted, live))
}

/** Fill missing loaded-window facts from the host's whole-journal answer; a floor from another epoch is ignored. */
export function selectStructuredAgentSessionContextUsage(
  journalItems: readonly AgentJournalRenderItem[],
  support: AgentSessionOptionsResult['contextUsage'],
  journalEpoch?: string | null,
  live?: AgentSessionContextUsage | null
): StructuredAgentContextUsage | null {
  return selectStructuredAgentContextUsage(
    journalItems,
    support?.current,
    support?.contextFloor && (!journalEpoch || support.contextFloor.epoch === journalEpoch)
      ? support.contextFloor.sequence
      : 0,
    live
  )
}

function mergeLiveContextUsage(
  persisted: AgentSessionContextUsage,
  live: AgentSessionContextUsage | null | undefined
): AgentSessionContextUsage {
  if (!live) {
    return persisted
  }
  const used =
    live.used && (!persisted.used || live.used.capturedAt >= persisted.used.capturedAt)
      ? live.used
      : persisted.used
  const window =
    live.window && (!persisted.window || live.window.capturedAt >= persisted.window.capturedAt)
      ? live.window
      : persisted.window
  const cost =
    live.cost && (!persisted.cost || live.cost.capturedAt >= persisted.cost.capturedAt)
      ? live.cost
      : persisted.cost
  const turnCost =
    live.turnCost &&
    (!persisted.turnCost || live.turnCost.capturedAt >= persisted.turnCost.capturedAt)
      ? live.turnCost
      : persisted.turnCost
  return {
    ...(cost ? { cost } : {}),
    ...(turnCost ? { turnCost } : {}),
    ...(used ? { used } : {}),
    ...(window ? { window } : {})
  }
}

function summarizeStructuredAgentContextFacts({
  used: fact,
  window,
  cost,
  turnCost
}: AgentSessionContextUsage): StructuredAgentContextUsage | null {
  const costFacts = {
    ...(cost ? { cost } : {}),
    ...(turnCost ? { turnCost } : {})
  }
  if (fact?.kind === 'report') {
    return {
      ...costFacts,
      usedTokens: fact.usedTokens,
      windowTokens: fact.windowTokens,
      percentage: fact.percentage,
      estimated: false,
      categories: fact.categories
    }
  }
  if (fact?.kind === 'percentage') {
    return {
      ...costFacts,
      usedTokens: null,
      windowTokens: null,
      percentage: Math.round(fact.percentage),
      estimated: false,
      categories: []
    }
  }
  if (fact?.kind !== 'estimate' || !window) {
    return cost || turnCost
      ? {
          ...costFacts,
          usedTokens: null,
          windowTokens: null,
          percentage: null,
          estimated: false,
          categories: []
        }
      : null
  }
  const usedTokens = contextTokensFromUsage(fact.usage)
  return {
    ...costFacts,
    usedTokens,
    windowTokens: window.tokens,
    percentage: Math.round((usedTokens / window.tokens) * 100),
    estimated: true,
    categories: []
  }
}
