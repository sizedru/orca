import { Checkbox } from '@/components/ui/checkbox'
import { useTranslate } from '@/i18n/use-translate'
import { setSortByPrice, useSortByPrice } from './sort-by-price'

export function ModelPriceSortToggle() {
  const t = useTranslate()
  const on = useSortByPrice()
  return (
    <label
      className="flex shrink-0 cursor-pointer items-center gap-1.5 text-xs text-muted-foreground"
      // Keep focus in search.
      onMouseDown={(event) => event.preventDefault()}
    >
      <Checkbox
        checked={on}
        tabIndex={-1}
        onCheckedChange={(checked) => setSortByPrice(checked === true)}
      />
      {t('agentPicker.sortByPrice', 'By price')}
    </label>
  )
}
