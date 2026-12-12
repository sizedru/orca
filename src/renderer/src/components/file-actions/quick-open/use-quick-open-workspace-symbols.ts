import { useEffect, useState } from 'react'
import { useAppStore } from '@/store'
import { detectLanguage } from '../../../../../shared/editor-language/editor-language-detect'
import {
  getFileExplorerOperationRoute,
  useFileListOperationOwner
} from '@/components/right-sidebar/file-explorer/navigation/file-explorer-operation-owner'
import { unwrapIpcErrorMessage } from '@/runtime/errors/ipc-error'
import { searchRuntimeFiles } from '@/runtime/files/search/runtime-file-search-client'
import { readWorktreeFileContent } from '@/runtime/files/reads/runtime-file-read-client'
import type { RuntimeFileOperationArgs } from '@/runtime/files/runtime-file-client-types'
import {
  searchWorkspaceSymbols,
  type WorkspaceSymbolHit
} from '@/lib/editor/navigation/workspace-symbol-resolver'

const SYMBOL_SEARCH_DEBOUNCE_MS = 120

export function useQuickOpenWorkspaceSymbols({
  enabled,
  worktreeId,
  worktreePath,
  query
}: {
  enabled: boolean
  worktreeId: string | null
  worktreePath: string | null
  query: string
}): {
  symbols: WorkspaceSymbolHit[]
  loading: boolean
  error: string | null
  runtimeEnvironmentId: string | null
} {
  const operationOwner = useFileListOperationOwner(worktreeId)
  const operationRoute = getFileExplorerOperationRoute(operationOwner)
  const routeConnectionId = operationRoute?.connectionId
  const routeTargetKind = operationRoute?.target.kind ?? null
  const routeTargetEnvironmentId =
    operationRoute?.target.kind === 'environment' ? operationRoute.target.environmentId : null
  const runtimeEnvironmentId =
    operationOwner.kind === 'runtime' ? operationOwner.environmentId : null
  const trimmed = query.trim()
  const requestKey =
    enabled && worktreeId && worktreePath && trimmed.length >= 2 && routeTargetKind
      ? `${worktreeId}\0${runtimeEnvironmentId ?? 'local'}\0${routeConnectionId ?? ''}\0${routeTargetKind}:${routeTargetEnvironmentId ?? ''}\0${worktreePath}\0${trimmed}`
      : ''

  const [settled, setSettled] = useState<{
    key: string
    symbols: WorkspaceSymbolHit[]
    error: string | null
  }>({ key: '', symbols: [], error: null })

  useEffect(() => {
    if (!requestKey || !worktreeId || !worktreePath || !routeTargetKind) {
      return
    }

    const target: RuntimeFileOperationArgs['target'] =
      routeTargetKind === 'environment' && routeTargetEnvironmentId
        ? { kind: 'environment', environmentId: routeTargetEnvironmentId }
        : { kind: 'local' }
    const controller = new AbortController()
    const timer = window.setTimeout(() => {
      const searchContext = {
        worktreeId,
        worktreePath,
        connectionId: routeConnectionId,
        target
      }
      void searchWorkspaceSymbols(
        { worktreePath, query: trimmed, signal: controller.signal },
        {
          searchFiles: (options, signal) => searchRuntimeFiles(searchContext, options, signal),
          readFile: async (targetPath) => {
            const result = await readWorktreeFileContent(searchContext, targetPath)
            return { content: result.content, isBinary: result.isBinary }
          }
        }
      )
        .then((hits) => {
          if (!controller.signal.aborted) {
            setSettled({ key: requestKey, symbols: hits, error: null })
          }
        })
        .catch((err: unknown) => {
          if (!controller.signal.aborted) {
            const rawMsg = err instanceof Error ? err.message : String(err)
            setSettled({
              key: requestKey,
              symbols: [],
              error: unwrapIpcErrorMessage(rawMsg) || 'Symbol search unavailable.'
            })
          }
        })
    }, SYMBOL_SEARCH_DEBOUNCE_MS)

    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [
    requestKey,
    worktreeId,
    worktreePath,
    routeConnectionId,
    routeTargetKind,
    routeTargetEnvironmentId,
    trimmed
  ])

  const isCurrentSettled = requestKey !== '' && settled.key === requestKey
  return {
    symbols: isCurrentSettled ? settled.symbols : [],
    loading: requestKey !== '' && !isCurrentSettled,
    error: isCurrentSettled ? settled.error : null,
    runtimeEnvironmentId
  }
}

/** Opens a workspace symbol result in the editor at its exact line/column and records navigation history. */
export function openWorkspaceSymbolHit(
  hit: WorkspaceSymbolHit,
  worktreeId: string,
  runtimeEnvironmentId: string | null
): void {
  const state = useAppStore.getState()
  const language = detectLanguage(hit.relativePath)
  state.navigateTo(
    worktreeId,
    hit.filePath,
    { lineNumber: hit.line, column: hit.column },
    {
      file: { relativePath: hit.relativePath, runtimeEnvironmentId, language },
      openOptions: {
        focusEditor: true,
        suppressActiveRuntimeFallback: runtimeEnvironmentId === null
      },
      matchLength: Math.max(0, hit.endColumn - hit.column),
      lfPosition: true
    }
  )
}
