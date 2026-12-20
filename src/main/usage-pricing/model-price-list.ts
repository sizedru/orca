import {
  modelPriceKey,
  type ModelPrice,
  type ModelPriceQuery
} from '../../shared/usage-model-price'
import {
  resolveOpenRouterPricingRate,
  whenModelsDevCatalogWarmed
} from './models-dev-catalog-service'

const CLAUDE_ALIAS = /(?:^|\/)(?:fable|opus|sonnet|haiku)(?:\[[^\]]*\])?$/i

/** A Claude family alias names no version, so the row's label ("Opus 5.5") has to. */
export function modelPriceLookupName({ id, label }: ModelPriceQuery): string | null {
  if (!CLAUDE_ALIAS.test(id)) {
    return id
  }
  const named = /(fable|opus|sonnet|haiku)\s+(\d+(?:\.\d+)?)/i.exec(label)
  return named ? `claude-${named[1].toLowerCase()}-${named[2]}` : null
}

export async function listOpenRouterModelPrices(
  queries: readonly ModelPriceQuery[]
): Promise<Record<string, ModelPrice | null>> {
  await whenModelsDevCatalogWarmed()
  const prices: Record<string, ModelPrice | null> = {}
  for (const query of queries) {
    const name = modelPriceLookupName(query)
    const rate = name ? resolveOpenRouterPricingRate(name) : null
    prices[modelPriceKey(query)] = rate
      ? { input: rate.inputPerMillionUsd, output: rate.outputPerMillionUsd }
      : null
  }
  return prices
}
