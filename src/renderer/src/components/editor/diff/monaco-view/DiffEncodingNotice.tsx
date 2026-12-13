import { useTranslate } from '@/i18n/use-translate'
import { hasByteOrderMark } from '../../../../../../shared/text/byte-order-mark'

export function DiffEncodingNotice({
  original,
  modified
}: {
  original: string
  modified: string
}): React.JSX.Element | null {
  const t = useTranslate()
  const added = hasByteOrderMark(modified)
  if (hasByteOrderMark(original) === added) {
    return null
  }
  return (
    <div className="border-b border-border/60 bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
      {added
        ? t('auto.components.editor.diff.utf8BomAdded', 'Encoding change: UTF-8 BOM added')
        : t('auto.components.editor.diff.utf8BomRemoved', 'Encoding change: UTF-8 BOM removed')}
    </div>
  )
}
