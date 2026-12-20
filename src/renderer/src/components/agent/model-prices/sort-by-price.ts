import { useSyncExternalStore } from 'react'
import { modelPriceKey, type ModelPriceQuery } from '../../../../../shared/usage-model-price'
import type { ModelPrices } from './use-model-prices'

const STORAGE_KEY = 'orca.agentPicker.sortByPrice'
const listeners = new Set<() => void>()

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

const read = (): boolean => globalThis.localStorage?.getItem(STORAGE_KEY) === '1'

export function setSortByPrice(on: boolean): void {
  globalThis.localStorage?.setItem(STORAGE_KEY, on ? '1' : '0')
  listeners.forEach((listener) => listener())
}

export const useSortByPrice = (): boolean => useSyncExternalStore(subscribe, read, () => false)

/** Dearest output first, input breaking ties; unpriced rows keep their order at the bottom. */
export function sortRowsByPrice<Row>(
  rows: readonly Row[],
  prices: ModelPrices,
  query: (row: Row) => ModelPriceQuery
): Row[] {
  const rank = (row: Row) => prices.get(modelPriceKey(query(row)))
  return [...rows].sort((left, right) => {
    const a = rank(left)
    const b = rank(right)
    if (!a || !b) {
      return Number(!a) - Number(!b)
    }
    return b.output - a.output || b.input - a.input
  })
}
