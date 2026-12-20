import type { ReactElement } from 'react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { formatModelPrice } from './model-prices/ModelPriceTag'
import type { ModelPrice } from '../../../../shared/usage-model-price'

/** The narrow list cuts long names off, so hovering a row spells out the name and price. */
export function ModelRowTooltip({
  name,
  price,
  children
}: {
  name: string
  price: ModelPrice | null | undefined
  children: ReactElement
}) {
  const t = useTranslate()
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent side="top" sideOffset={4} className="max-w-80 break-words">
        <div>{name}</div>
        {price ? (
          <div className="tabular-nums">
            {formatModelPrice(price)} ·{' '}
            {t('agentPicker.priceHint', 'OpenRouter, USD per 1M tokens: input / output')}
          </div>
        ) : null}
      </TooltipContent>
    </Tooltip>
  )
}
