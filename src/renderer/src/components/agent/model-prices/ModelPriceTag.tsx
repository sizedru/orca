import { useTranslate } from '@/i18n/use-translate'
import type { ModelPrice } from '../../../../../shared/usage-model-price'

const dollars = (value: number) => `$${Number(value.toFixed(value < 1 ? 3 : 2))}`

/** Nothing until the price is known; a dash when OpenRouter does not list the model. */
export function ModelPriceTag({ price }: { price: ModelPrice | null | undefined }) {
  const t = useTranslate()
  if (price === undefined) {
    return null
  }
  return (
    <span
      className="shrink-0 text-xs tabular-nums text-muted-foreground"
      title={t('agentPicker.priceHint', 'OpenRouter, USD per 1M tokens: input / output')}
    >
      {price ? `${dollars(price.input)} / ${dollars(price.output)}` : '—'}
    </span>
  )
}
