import type React from 'react'
import { useCallback, useEffect, useRef } from 'react'
import { useAppStore } from '@/store/index'
import type { FileSearchResultOwner } from '@/lib/files/search/file-search-result-owner'
import type {
  SearchFileResult,
  SearchMatch
} from '../../../../../../shared/file-search/code-search-types'
import { openMatchResult } from '../content-search/search-match-open'

/** Opens a text match only when its result generation still belongs to the live draft. */
export function useOpenSearchMatch({
  resultOwner,
  resultQuery,
  liveQueryRef,
  isCurrentOwner
}: {
  resultOwner: FileSearchResultOwner | null
  resultQuery: string
  liveQueryRef: React.RefObject<string>
  isCurrentOwner: (owner: FileSearchResultOwner | null | undefined) => boolean
}): (fileResult: SearchFileResult, match: SearchMatch) => void {
  const navigateTo = useAppStore((s) => s.navigateTo)
  const setMarkdownViewMode = useAppStore((s) => s.setMarkdownViewMode)
  const mountedRef = useRef(true)
  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])
  return useCallback(
    (fileResult: SearchFileResult, match: SearchMatch) => {
      const canApply = (): boolean =>
        mountedRef.current && resultQuery === liveQueryRef.current && isCurrentOwner(resultOwner)
      if (!canApply()) {
        return
      }
      openMatchResult({ resultOwner, fileResult, match, navigateTo, setMarkdownViewMode, canApply })
    },
    [isCurrentOwner, liveQueryRef, navigateTo, resultOwner, resultQuery, setMarkdownViewMode]
  )
}
