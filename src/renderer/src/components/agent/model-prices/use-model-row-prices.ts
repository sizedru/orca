import { modelPriceKey, type ModelPriceQuery } from '../../../../../shared/usage-model-price'
import { sortRowsByPrice, useSortByPrice } from './sort-by-price'
import { useModelPrices } from './use-model-prices'

/** A model list with its prices, each section ordered by price while that is switched on. */
export function useModelRowPrices<Row>(
  rows: readonly Row[],
  legacyRows: readonly Row[],
  query: (row: Row) => ModelPriceQuery
) {
  const prices = useModelPrices(
    [...rows, ...legacyRows].map((row) => {
      const { id, label } = query(row)
      return { id, label }
    })
  )
  const byPrice = useSortByPrice()
  const order = (list: readonly Row[]) => (byPrice ? sortRowsByPrice(list, prices, query) : list)
  return {
    rows: order(rows),
    legacyRows: order(legacyRows),
    priceOf: (row: Row) => prices.get(modelPriceKey(query(row)))
  }
}
