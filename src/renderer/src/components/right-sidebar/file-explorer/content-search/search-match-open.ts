import { detectLanguage } from '../../../../../../shared/editor-language/editor-language-detect'
import type { FileSearchResultOwner } from '@/lib/files/search/file-search-result-owner'
import type {
  SearchFileResult,
  SearchMatch
} from '../../../../../../shared/file-search/code-search-types'
import type { EditorNavigationSlice } from '@/store/slices/editor/navigation/editor-navigation-types'

export function openMatchResult(params: {
  resultOwner: FileSearchResultOwner | null
  fileResult: SearchFileResult
  match: SearchMatch
  navigateTo: EditorNavigationSlice['navigateTo']
  setMarkdownViewMode: (fileId: string, mode: 'source') => void
  canApply?: () => boolean
}): void {
  const { resultOwner, fileResult, match, navigateTo, setMarkdownViewMode, canApply } = params
  if (!resultOwner) {
    return
  }

  const language = detectLanguage(fileResult.relativePath)
  navigateTo(
    resultOwner.worktreeId,
    fileResult.filePath,
    { lineNumber: match.line, column: match.column },
    {
      file: {
        relativePath: fileResult.relativePath,
        runtimeEnvironmentId: resultOwner.runtimeEnvironmentId,
        language
      },
      openOptions: {
        suppressActiveRuntimeFallback: resultOwner.runtimeEnvironmentId === null
      },
      beforeOpen: (fileId) => {
        if (language === 'markdown') {
          setMarkdownViewMode(fileId, 'source')
        }
      },
      lfPosition: true,
      matchLength: match.matchLength,
      canApply
    }
  )
}
