import { useCallback } from 'react'
import { translate } from '@/i18n/i18n'
import {
  hasByteOrderMark,
  withByteOrderMark,
  withoutByteOrderMark
} from '../../../../../../shared/text/byte-order-mark'
import { getLargeDiffRenderLimit } from '../../../../../../shared/source-control/diff/large-diff-render-limit'
import type { LargeDiffRenderLimit } from '../../../../../../shared/source-control/diff/large-diff-render-limit'

export function DiffEncodingNotice({ notice }: { notice: string }): React.JSX.Element {
  return (
    <div className="border-b border-border/60 bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
      {notice}
    </div>
  )
}

export function diffEncodingContent(
  original: string,
  modified: string
): {
  original: string
  modified: string
  modifiedHasBom: boolean
  notice: string | null
} {
  const originalHasBom = hasByteOrderMark(original)
  const modifiedHasBom = hasByteOrderMark(modified)
  return {
    original: withoutByteOrderMark(original),
    modified: withoutByteOrderMark(modified),
    modifiedHasBom,
    notice:
      originalHasBom === modifiedHasBom
        ? null
        : originalHasBom
          ? translate(
              'auto.components.editor.diff.utf8BomRemoved',
              'Encoding change: UTF-8 BOM removed'
            )
          : translate(
              'auto.components.editor.diff.utf8BomAdded',
              'Encoding change: UTF-8 BOM added'
            )
  }
}

export function saveDiffContent(
  content: string,
  onSave: ((content: string) => void) | undefined,
  hasBom: boolean
): void {
  onSave?.(withByteOrderMark(content, hasBom))
}

export function useDiffSaveWithEncoding(
  onSave: ((content: string) => void) | undefined,
  hasBom: boolean
): (content: string) => void {
  return useCallback((content) => saveDiffContent(content, onSave, hasBom), [onSave, hasBom])
}

export function diffRenderLimit(
  provided: LargeDiffRenderLimit | undefined,
  original: string,
  modified: string
): LargeDiffRenderLimit {
  return (
    provided ?? getLargeDiffRenderLimit({ originalContent: original, modifiedContent: modified })
  )
}
