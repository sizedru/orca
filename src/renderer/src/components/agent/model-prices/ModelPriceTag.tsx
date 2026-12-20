import type { ModelPrice } from '../../../../../shared/usage-model-price'

const dollars = (value: number) => `$${Number(value.toFixed(value < 1 ? 3 : 2))}`

export const formatModelPrice = (price: ModelPrice) =>
  `${dollars(price.input)} / ${dollars(price.output)}`

/** Nothing until the price is known; a dash when OpenRouter does not list the model. */
export function ModelPriceTag({ price }: { price: ModelPrice | null | undefined }) {
  if (price === undefined) {
    return null
  }
  return (
    <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
      {price ? formatModelPrice(price) : '—'}
    </span>
  )
}
