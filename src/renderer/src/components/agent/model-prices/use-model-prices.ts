import { useEffect, useSyncExternalStore } from 'react'
import {
  modelPriceKey,
  type ModelPrice,
  type ModelPriceQuery
} from '../../../../../shared/usage-model-price'

const TTL_MS = 60 * 60 * 1000

export type ModelPrices = ReadonlyMap<string, ModelPrice | null>

let prices: ModelPrices = new Map()
let loadedAt = 0
const requested = new Set<string>()
const listeners = new Set<() => void>()

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

const snapshot = (): ModelPrices => prices

async function load(queries: readonly ModelPriceQuery[]): Promise<void> {
  if (loadedAt && Date.now() - loadedAt > TTL_MS) {
    requested.clear()
    loadedAt = 0
  }
  const missing = queries.filter((query) => !requested.has(modelPriceKey(query)))
  if (!missing.length) {
    return
  }
  missing.forEach((query) => requested.add(modelPriceKey(query)))
  try {
    // The web client has no local catalog, so its rows stay unpriced.
    const found = await window.api.modelPrices?.openRouter(missing)
    if (found) {
      loadedAt ||= Date.now()
      prices = new Map([...prices, ...Object.entries(found)])
      listeners.forEach((listener) => listener())
    }
  } catch {
    missing.forEach((query) => requested.delete(modelPriceKey(query)))
  }
}

export function useModelPrices(queries: readonly ModelPriceQuery[]): ModelPrices {
  const known = useSyncExternalStore(subscribe, snapshot)
  const wanted = queries.map(modelPriceKey).join('\n')
  useEffect(() => {
    void load(queries)
    // Why keyed by content: callers rebuild the array on every render.
  }, [wanted]) // eslint-disable-line react-hooks/exhaustive-deps
  return known
}
