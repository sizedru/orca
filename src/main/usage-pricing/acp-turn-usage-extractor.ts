import {
  isUsageRecord,
  normalizeTurnTokenUsage,
  type NormalizedTurnTokens
} from './token-usage-normalizer'

export type PricedTokenSlice = {
  model: string | null
  tokens: NormalizedTurnTokens
}

function asRecord(value: unknown) {
  return isUsageRecord(value) ? value : null
}

function validModelString(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null
  }
  const trimmed = value.trim()
  if (!trimmed || trimmed === 'default' || trimmed === 'auto') {
    return null
  }
  return trimmed
}

export function extractAcpUsageUpdateMeta(
  meta: unknown,
  fallbackModel: string | null
): {
  modelHint: string | null
  slices: PricedTokenSlice[]
  accumulateSteps: boolean
} {
  const rec = asRecord(meta)
  if (!rec) {
    return { modelHint: null, slices: [], accumulateSteps: false }
  }
  const claudeModel = validModelString(rec['_claude/model'])
  const modelHint = claudeModel ?? fallbackModel

  const stepUsage = asRecord(rec.orcaStepUsage)
  if (stepUsage) {
    const tokens = normalizeTurnTokenUsage(stepUsage, { inputIncludesCache: true })
    const model = validModelString(stepUsage.model) ?? modelHint
    return {
      modelHint: model,
      slices: tokens ? [{ model, tokens }] : [],
      accumulateSteps: true
    }
  }

  const agy = asRecord(rec.antigravity)
  const agyTurn = agy ? asRecord(agy.turnUsage) : null
  if (agyTurn) {
    const tokens = normalizeTurnTokenUsage(agyTurn)
    return {
      modelHint,
      slices: tokens ? [{ model: modelHint, tokens }] : [],
      accumulateSteps: false
    }
  }

  return { modelHint, slices: [], accumulateSteps: false }
}

function extractModelUsageMap(
  mapObj: Record<string, unknown>,
  fallbackModel: string | null
): PricedTokenSlice[] {
  const slices: PricedTokenSlice[] = []
  for (const [modelKey, rawCounts] of Object.entries(mapObj)) {
    const tokens = normalizeTurnTokenUsage(rawCounts)
    if (tokens) {
      slices.push({ model: validModelString(modelKey) ?? fallbackModel, tokens })
    }
  }
  return slices
}

export function extractGrokTurnCompletedSlices(
  update: unknown,
  fallbackModel: string | null
): PricedTokenSlice[] {
  const rec = asRecord(update)
  if (!rec || rec.sessionUpdate !== 'turn_completed') {
    return []
  }
  const usage = asRecord(rec.usage)
  if (!usage) {
    return []
  }
  const modelUsage = asRecord(usage.modelUsage)
  if (modelUsage) {
    const mapped = extractModelUsageMap(modelUsage, fallbackModel)
    if (mapped.length > 0) {
      return mapped
    }
  }
  const tokens = normalizeTurnTokenUsage(usage)
  return tokens ? [{ model: fallbackModel, tokens }] : []
}

export function extractAcpPromptResultSlices(
  response: unknown,
  fallbackModel: string | null
): PricedTokenSlice[] {
  const res = asRecord(response)
  if (!res) {
    return []
  }
  const meta = asRecord(res._meta)
  const metaModel = validModelString(meta?.modelId) ?? fallbackModel

  // 1. Multi-model array: PromptResponse._meta.quota.model_usage[]
  const quota = meta ? asRecord(meta.quota) : null
  if (quota && Array.isArray(quota.model_usage)) {
    const slices: PricedTokenSlice[] = []
    for (const item of quota.model_usage) {
      const entry = asRecord(item)
      if (!entry) {
        continue
      }
      const tokens = normalizeTurnTokenUsage(entry.token_count ?? entry.usage ?? entry)
      if (tokens) {
        slices.push({ model: validModelString(entry.model) ?? metaModel, tokens })
      }
    }
    if (slices.length > 0) {
      return slices
    }
  }

  // 2. Grok / dict model breakdown: PromptResponse._meta.usage.modelUsage{}
  const metaUsage = meta ? asRecord(meta.usage) : null
  const modelUsageMap = metaUsage ? asRecord(metaUsage.modelUsage) : null
  if (modelUsageMap) {
    const slices = extractModelUsageMap(modelUsageMap, metaModel)
    if (slices.length > 0) {
      return slices
    }
  }

  // 3. Standard PromptResponse.usage (unstable ACP v1)
  const topUsage = normalizeTurnTokenUsage(res.usage)
  if (topUsage) {
    return [{ model: metaModel, tokens: topUsage }]
  }

  // 4. Fallback PromptResponse._meta.usage or PromptResponse._meta (when input/output present)
  const fallbackMetaUsage = normalizeTurnTokenUsage(metaUsage ?? meta)
  if (fallbackMetaUsage) {
    return [{ model: metaModel, tokens: fallbackMetaUsage }]
  }

  return []
}
