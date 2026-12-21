// Bound replayed context facts to what live writers can produce.

import * as z from 'zod'
import {
  MAX_CONTEXT_CATEGORIES,
  MAX_TURN_PRICE_PARTS,
  MAX_CONTEXT_CATEGORY_NAME_CHARS,
  MAX_CONTEXT_MODEL_ID_CHARS,
  type AgentSessionContextUsage
} from './agent-session-context-usage'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'

const TokenCount = lazyZodSchema(() => z.number().finite().nonnegative())
const WindowTokens = lazyZodSchema(() => z.number().finite().positive())
const CapturedAt = lazyZodSchema(() => z.number().finite())
const ModelId = lazyZodSchema(() => z.string().min(1).max(MAX_CONTEXT_MODEL_ID_CHARS))

const TokenUsage = lazyZodSchema(() =>
  z.object({
    inputTokens: TokenCount,
    cacheCreationInputTokens: TokenCount,
    cacheReadInputTokens: TokenCount,
    outputTokens: TokenCount
  })
)

export const AgentSessionCostSourceSchema = lazyZodSchema(() => z.enum(['reported', 'openrouter']))

export const AgentSessionTurnTokensSchema = lazyZodSchema(() =>
  z.object({
    freshInput: TokenCount,
    output: TokenCount,
    cacheRead: TokenCount,
    cacheWrite: TokenCount
  })
)

export const AgentSessionPriceDetailsSchema = lazyZodSchema(() =>
  z
    .array(
      z.object({
        model: ModelId,
        tokens: AgentSessionTurnTokensSchema,
        cacheWrite5m: TokenCount,
        cacheWrite1h: TokenCount,
        webSearchRequests: TokenCount,
        rates: z
          .object({
            provider: ModelId,
            modelKey: ModelId,
            aboveTokens: TokenCount,
            input: TokenCount,
            output: TokenCount,
            cacheRead: TokenCount,
            cacheWrite: TokenCount,
            cacheWrite1h: TokenCount.optional(),
            webSearchUsd: TokenCount.optional()
          })
          .nullable()
      })
    )
    .min(1)
    .max(MAX_TURN_PRICE_PARTS)
)

export const AgentSessionTurnCostSchema = lazyZodSchema(() =>
  z.object({
    amount: z.number().finite().nonnegative().nullable(),
    currency: z.string().regex(/^[A-Z]{3}$/),
    source: AgentSessionCostSourceSchema,
    model: ModelId.optional(),
    tokens: AgentSessionTurnTokensSchema.optional(),
    priceDetails: AgentSessionPriceDetailsSchema.optional(),
    check: z.literal(true).optional(),
    capturedAt: CapturedAt
  })
)

export const AgentSessionCostSchema = lazyZodSchema(() =>
  z.object({
    amount: z.number().finite().nonnegative(),
    currency: z.string().regex(/^[A-Z]{3}$/),
    source: AgentSessionCostSourceSchema.optional(),
    estimatedAmount: z.number().finite().positive().optional(),
    capturedAt: CapturedAt
  })
)

const Used = lazyZodSchema(() =>
  z.discriminatedUnion('kind', [
    z.object({
      kind: z.literal('report'),
      model: ModelId,
      usedTokens: TokenCount,
      windowTokens: WindowTokens,
      percentage: z.number().finite(),
      autoCompactAtTokens: TokenCount.optional(),
      categories: z
        .array(
          z.object({
            name: z.string().min(1).max(MAX_CONTEXT_CATEGORY_NAME_CHARS),
            tokens: TokenCount,
            deferred: z.literal(true).optional()
          })
        )
        .max(MAX_CONTEXT_CATEGORIES),
      capturedAt: CapturedAt
    }),
    z.object({ kind: z.literal('estimate'), usage: TokenUsage, capturedAt: CapturedAt }),
    z.object({
      kind: z.literal('percentage'),
      percentage: z.number().finite().nonnegative(),
      capturedAt: CapturedAt
    }),
    z.object({ kind: z.literal('unknown'), capturedAt: CapturedAt })
  ])
)

export const AgentSessionContextUsageSchema = lazyZodSchema(() =>
  z.object({
    window: z.object({ tokens: WindowTokens, capturedAt: CapturedAt }).optional(),
    used: Used.optional(),
    cost: AgentSessionCostSchema.optional(),
    turnCost: AgentSessionTurnCostSchema.optional()
  })
)

export function isAdmissibleAgentSessionContextUsage(
  value: unknown
): value is AgentSessionContextUsage {
  return AgentSessionContextUsageSchema.validate(value)
}

type Admits<T extends true> = T
export type CanonicalContextUsageIsAdmissible = Admits<
  AgentSessionContextUsage extends z.input<typeof AgentSessionContextUsageSchema> ? true : false
>
