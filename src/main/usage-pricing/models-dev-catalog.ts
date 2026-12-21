import {
  MODEL_PRICING as CLAUDE_PRICING,
  normalizeModelForPricing as claudePricingKey
} from '../claude-usage/claude-model-pricing'
import {
  LONG_CONTEXT_THRESHOLD_TOKENS,
  MODEL_PRICING as CODEX_PRICING,
  normalizeModelForPricing as codexPricingKey
} from '../codex-usage/codex-model-pricing'
import { isUsageRecord } from './token-usage-normalizer'

type TokenRates = {
  inputPerMillionUsd: number
  outputPerMillionUsd: number
  cacheReadPerMillionUsd: number
  cacheWritePerMillionUsd: number
}

export type ModelPricingRate = TokenRates & {
  provider: string
  modelKey: string
  contextWindowTokens: number | null
  contextTiers?: (TokenRates & { aboveTokens: number })[]
}

type IndexedModelEntry = ModelPricingRate & {
  normalizedKey: string
}

type IndexedProvider = {
  provider: string
  byNormalizedKey: Map<string, IndexedModelEntry>
}

const PROVIDER_PRIORITY = [
  'openrouter',
  'anthropic',
  'openai',
  'google',
  'xai',
  'mistral',
  'meta',
  'zai',
  'deepseek',
  'opencode',
  'opencode-go'
] as const

const FLAT_VENDOR_PREFIXES = [
  'mistralai-',
  'anthropic-',
  'deepseek-',
  'moonshotai-',
  'moonshot-',
  'openai-',
  'google-',
  'mistral-',
  'minimax-',
  'z-ai-',
  'x-ai-',
  'zai-',
  'xai-',
  'meta-',
  'qwen-'
] as const

const EFFORT_SUFFIXES = [
  '-thinking',
  '-minimal',
  '-preview',
  '-medium',
  '-latest',
  '-xhigh',
  '-ultra',
  '-high',
  '-fast',
  '-low',
  '-max'
] as const

const IGNORED_MODEL_IDS = new Set(['default', 'auto', 'unknown', ''])

export function normalizeModelLookupKey(id: string): string {
  const slashIndex = id.lastIndexOf('/')
  const bare = slashIndex !== -1 ? id.slice(slashIndex + 1) : id
  return bare.trim().toLowerCase().replaceAll('.', '-')
}

export function buildModelLookupCandidates(rawModelId: string): string[] {
  const trimmed = rawModelId.trim()
  if (!trimmed) {
    return []
  }
  const bracketCut = trimmed.indexOf('[')
  const withoutBracket = (bracketCut !== -1 ? trimmed.slice(0, bracketCut) : trimmed).trim()
  const colonCut = withoutBracket.indexOf(':')
  const base = (colonCut !== -1 ? withoutBracket.slice(0, colonCut) : withoutBracket).trim()
  if (!base || IGNORED_MODEL_IDS.has(base.toLowerCase())) {
    return []
  }

  const candidates: string[] = []
  const seen = new Set<string>()
  const push = (value: string): void => {
    const clean = value.trim()
    if (clean && !IGNORED_MODEL_IDS.has(clean) && !seen.has(clean)) {
      seen.add(clean)
      candidates.push(clean)
    }
  }

  const normalized = normalizeModelLookupKey(base)
  push(normalized)

  for (const prefix of FLAT_VENDOR_PREFIXES) {
    if (normalized.startsWith(prefix) && normalized.length > prefix.length) {
      push(normalized.slice(prefix.length))
    }
  }

  for (const candidate of candidates.slice()) {
    for (const suffix of EFFORT_SUFFIXES) {
      if (candidate.endsWith(suffix) && candidate.length > suffix.length) {
        push(candidate.slice(0, -suffix.length))
      }
    }
  }

  for (const candidate of candidates.slice()) {
    const withoutIsoDate = candidate.replace(/-(?:20\d{2}-\d{2}-\d{2}|20\d{6}|\d{4})$/, '')
    if (withoutIsoDate !== candidate) {
      push(withoutIsoDate)
    }
  }

  push(normalized.replace(/^(grok-\d+-\d+)-build(?:-fast)?$/, '$1'))
  const museBase = normalized.replace(/^(muse-[a-z]+)-full-(\d+-\d+)$/, '$1-$2')
  push(museBase)
  push(museBase.replace(/^(muse-(?:wonder|ember))-1-0$/, '$1'))
  if (/^opencode(?:-go)?\//i.test(base)) {
    push(normalized.replace(/-free$/, ''))
  }

  return candidates
}

function finiteNonNegative(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null
}

function finitePositiveInt(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : null
}

function contextTiers(raw: unknown): ModelPricingRate['contextTiers'] {
  if (!Array.isArray(raw)) {
    return undefined
  }
  const tiers: NonNullable<ModelPricingRate['contextTiers']> = []
  for (const entry of raw) {
    if (!isUsageRecord(entry) || !isUsageRecord(entry.tier) || entry.tier.type !== 'context') {
      continue
    }
    const aboveTokens = finitePositiveInt(entry.tier.size)
    const input = finiteNonNegative(entry.input)
    const output = finiteNonNegative(entry.output)
    if (aboveTokens && input !== null && output !== null) {
      tiers.push({
        aboveTokens,
        inputPerMillionUsd: input,
        outputPerMillionUsd: output,
        cacheReadPerMillionUsd: finiteNonNegative(entry.cache_read) ?? input,
        cacheWritePerMillionUsd: finiteNonNegative(entry.cache_write) ?? input
      })
    }
  }
  return tiers.sort((a, b) => b.aboveTokens - a.aboveTokens)
}

export type IndexedModelsDevCatalog = {
  providers: readonly IndexedProvider[]
}

export function indexModelsDevCatalog(rawCatalog: unknown): IndexedModelsDevCatalog | null {
  if (!isUsageRecord(rawCatalog)) {
    return null
  }
  const preferredProviders = new Set<string>(PROVIDER_PRIORITY)
  const providerOrder = [
    ...PROVIDER_PRIORITY.filter((key) => Object.hasOwn(rawCatalog, key)),
    ...Object.keys(rawCatalog).filter((key) => !preferredProviders.has(key))
  ]

  const providers: IndexedProvider[] = []
  for (const provider of providerOrder) {
    const providerVal = rawCatalog[provider]
    if (!isUsageRecord(providerVal)) {
      continue
    }
    const modelsVal = providerVal.models
    if (!isUsageRecord(modelsVal)) {
      continue
    }
    const byNormalizedKey = new Map<string, IndexedModelEntry>()
    for (const [modelKey, rawEntry] of Object.entries(modelsVal)) {
      if (modelKey.includes(':')) {
        continue
      }
      if (!isUsageRecord(rawEntry) || !isUsageRecord(rawEntry.cost)) {
        continue
      }
      const { cost: costObj, limit } = rawEntry
      const input = finiteNonNegative(costObj.input) ?? 0
      const output = finiteNonNegative(costObj.output) ?? 0
      if (input === 0 && output === 0) {
        continue
      }
      const cacheRead = finiteNonNegative(costObj.cache_read) ?? 0
      const rawCacheWrite = finiteNonNegative(costObj.cache_write)
      const cacheWrite = rawCacheWrite !== null && rawCacheWrite > 0 ? rawCacheWrite : input
      const contextWindowTokens = isUsageRecord(limit) ? finitePositiveInt(limit.context) : null
      const normalizedKey = normalizeModelLookupKey(modelKey)
      if (!normalizedKey || byNormalizedKey.has(normalizedKey)) {
        continue
      }
      byNormalizedKey.set(normalizedKey, {
        provider,
        modelKey,
        normalizedKey,
        inputPerMillionUsd: input,
        outputPerMillionUsd: output,
        cacheReadPerMillionUsd: cacheRead,
        cacheWritePerMillionUsd: cacheWrite,
        contextTiers: contextTiers(costObj.tiers),
        contextWindowTokens
      })
    }
    if (byNormalizedKey.size > 0) {
      providers.push({ provider, byNormalizedKey })
    }
  }

  return providers.length > 0 ? { providers } : null
}

export function lookupModelInCatalog(
  catalog: IndexedModelsDevCatalog | null,
  rawModelId: string | null | undefined
): ModelPricingRate | null {
  if (!catalog || !rawModelId) {
    return null
  }
  const candidates = buildModelLookupCandidates(rawModelId)
  if (candidates.length === 0) {
    return null
  }
  for (const provider of catalog.providers) {
    for (const candidate of candidates) {
      const hit = provider.byNormalizedKey.get(candidate)
      if (hit) {
        return hit
      }
    }
  }
  // Fall back to base model rates only when no provider prices the `-contributor` tier directly.
  const withoutContributor = rawModelId.trim().replace(/-contributor$/i, '')
  if (withoutContributor !== rawModelId.trim()) {
    return lookupModelInCatalog(catalog, withoutContributor)
  }
  return null
}

export function fallbackBuiltInModelRate(
  rawModelId: string | null | undefined
): ModelPricingRate | null {
  if (!rawModelId) {
    return null
  }
  const bare = rawModelId.slice(rawModelId.lastIndexOf('/') + 1).split('[')[0]
  const codexKey = codexPricingKey(bare)
  const codex = codexKey ? CODEX_PRICING[codexKey] : undefined
  if (codex) {
    const writeMultiplier = codexKey && /^gpt-(?:5\.[6-9]|[6-9])/.test(codexKey) ? 1.25 : 1
    const long = codex.longContext
    return {
      provider: 'openai',
      modelKey: rawModelId,
      inputPerMillionUsd: codex.input,
      outputPerMillionUsd: codex.output,
      cacheReadPerMillionUsd: codex.cachedInput,
      cacheWritePerMillionUsd: codex.input * writeMultiplier,
      contextTiers: long
        ? [
            {
              aboveTokens: LONG_CONTEXT_THRESHOLD_TOKENS,
              inputPerMillionUsd: long.input,
              outputPerMillionUsd: long.output,
              cacheReadPerMillionUsd: long.cachedInput,
              cacheWritePerMillionUsd: long.input * writeMultiplier
            }
          ]
        : undefined,
      contextWindowTokens: null
    }
  }
  const claudeKey = claudePricingKey(bare)
  const claude = claudeKey ? CLAUDE_PRICING[claudeKey] : undefined
  if (claude) {
    return {
      provider: 'anthropic',
      modelKey: rawModelId,
      inputPerMillionUsd: claude.input,
      outputPerMillionUsd: claude.output,
      cacheReadPerMillionUsd: claude.cacheRead,
      cacheWritePerMillionUsd: claude.cacheWrite,
      contextWindowTokens: null
    }
  }
  return null
}
