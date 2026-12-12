import type * as Monaco from 'monaco-editor'
import { useAppStore } from '@/store/index'
import { runtimeEnvironmentIdOrLocalUnlessTwin } from '@/lib/workspace/ownership/worktree-runtime-owner'
import { areSameFilePaths } from './definition-candidate-ranking'
import { getNavigationModelContext } from './monaco-navigation-context'
import { editorNavigationHistory, type EditorNavigationLocation } from './navigation-history'

export type HistoryEditorContext = {
  worktreeId: string
  filePath: string
  relativePath: string
  mode?: 'edit' | 'diff'
  diffSide?: 'original' | 'modified'
}

// Monaco CursorChangeReason.Explicit === 3 (mouse click, keyboard nav, etc.).
const CURSOR_REASON_EXPLICIT = 3
const IGNORED_CURSOR_SOURCES = new Set([
  'model',
  'modelChange',
  'recoverFromMarkers',
  'viewState',
  'type',
  'paste',
  'cut',
  'deleteLeft',
  'deleteRight',
  'undo',
  'redo'
])

function resolveRuntimeEnvironmentId(worktreeId: string): string | null {
  return runtimeEnvironmentIdOrLocalUnlessTwin(useAppStore.getState(), worktreeId) ?? null
}

function isProgrammaticJumpSource(source: string): boolean {
  return (
    source === 'quickOpen' ||
    source === 'code.jump' ||
    source === 'editor.action.gotoLine' ||
    source.startsWith('code.') ||
    source.includes('Definition')
  )
}

/** Extracts 1-based line, column, and highlight span from a Monaco range or position. */
export function extractTargetCoords(
  selectionOrPosition: Monaco.IRange | Monaco.IPosition | undefined,
  fallback: { line: number; column: number; matchLength: number }
): { line: number; column: number; matchLength: number } {
  const line =
    selectionOrPosition && 'startLineNumber' in selectionOrPosition
      ? selectionOrPosition.startLineNumber
      : (selectionOrPosition?.lineNumber ?? fallback.line)
  const column =
    selectionOrPosition && 'startColumn' in selectionOrPosition
      ? selectionOrPosition.startColumn
      : (selectionOrPosition?.column ?? fallback.column)
  const selectedSpan =
    selectionOrPosition &&
    'startLineNumber' in selectionOrPosition &&
    selectionOrPosition.startLineNumber === selectionOrPosition.endLineNumber
      ? selectionOrPosition.endColumn - selectionOrPosition.startColumn
      : 0
  return { line, column, matchLength: selectedSpan > 0 ? selectedSpan : fallback.matchLength }
}

/** Captures the active Monaco editor's cursor location for Back/Forward history origin tracking. */
export function buildEditorOriginLocation(
  source: Monaco.editor.ICodeEditor
): EditorNavigationLocation | null {
  const sourceModel = source.getModel()
  const sourceContext = sourceModel ? getNavigationModelContext(sourceModel.uri.toString()) : null
  const sourcePos = source.getPosition()
  if (!sourceContext || !sourcePos) {
    return null
  }
  return {
    worktreeId: sourceContext.worktreeId,
    filePath: sourceContext.filePath,
    relativePath: sourceContext.relativePath,
    runtimeEnvironmentId: resolveRuntimeEnvironmentId(sourceContext.worktreeId),
    line: sourcePos.lineNumber,
    column: sourcePos.column,
    mode: sourceContext.mode ?? 'edit',
    diffSide: sourceContext.diffSide
  }
}

/** Handles same-file definition/Peek jumps while skipping duplicate history entries on unused declarations. */
export function openSameFileNavigationJump(
  source: Monaco.editor.ICodeEditor,
  selectionOrPosition?: Monaco.IRange | Monaco.IPosition
): boolean {
  const origin = buildEditorOriginLocation(source)
  const model = source.getModel()
  if (!origin || !model || !selectionOrPosition) {
    return false
  }
  const { line, column } = extractTargetCoords(selectionOrPosition, {
    line: origin.line,
    column: origin.column,
    matchLength: 0
  })
  const state = useAppStore.getState()
  const file = state.openFiles.find(
    (candidate) =>
      candidate.mode === 'edit' &&
      candidate.worktreeId === origin.worktreeId &&
      areSameFilePaths(candidate.filePath, origin.filePath)
  )
  if (!file || origin.mode === 'diff') {
    return false
  }
  state.navigateTo(
    origin.worktreeId,
    file.filePath,
    { lineNumber: line, column },
    { open: false, fileId: file.id, intentional: true }
  )
  return true
}

/** Subscribes to explicit cursor movements and Quick Open / Go-to-Line jumps to populate history. */
export function installEditorNavigationHistoryTracking(
  editorInstance: Monaco.editor.ICodeEditor,
  getContext: () => HistoryEditorContext | null
): () => void {
  let lastKnownPos = editorInstance.getPosition()

  const cursorSub = editorInstance.onDidChangeCursorPosition((event) => {
    const prevPos = lastKnownPos
    lastKnownPos = event.position

    if (editorNavigationHistory.isRestoring()) {
      return
    }
    const context = getContext()
    if (!context?.worktreeId || !context.filePath) {
      return
    }
    if (event.source && IGNORED_CURSOR_SOURCES.has(event.source)) {
      return
    }

    const isJump = Boolean(event.source && isProgrammaticJumpSource(event.source))
    // Monaco `Cmd+Shift+O` (`code.jump`) and `Ctrl+G` emit `reason = 0 (NotSet)`; allow them explicitly.
    if (!isJump && event.reason !== CURSOR_REASON_EXPLICIT) {
      return
    }
    if (event.source === 'api') {
      return
    }

    const runtimeEnvironmentId = resolveRuntimeEnvironmentId(context.worktreeId)
    if (isJump && prevPos) {
      editorNavigationHistory.record({
        worktreeId: context.worktreeId,
        filePath: context.filePath,
        relativePath: context.relativePath,
        runtimeEnvironmentId,
        line: prevPos.lineNumber,
        column: prevPos.column,
        mode: context.mode ?? 'edit',
        diffSide: context.diffSide
      })
    }

    editorNavigationHistory.record(
      {
        worktreeId: context.worktreeId,
        filePath: context.filePath,
        relativePath: context.relativePath,
        runtimeEnvironmentId,
        line: event.position.lineNumber,
        column: event.position.column,
        mode: context.mode ?? 'edit',
        diffSide: context.diffSide
      },
      { forceNewEntry: isJump }
    )
  })

  return () => {
    cursorSub.dispose()
  }
}

/** Navigates Back or Forward in the active worktree's editor cursor history. */
export function navigateEditorHistory(
  direction: 'back' | 'forward',
  _editorInstance: Monaco.editor.ICodeEditor,
  context: HistoryEditorContext | null
): boolean {
  if (!context?.worktreeId || !context.filePath) {
    return false
  }
  const state = useAppStore.getState()
  const stack = state.editorNavigationHistoryByWorktree[context.worktreeId]
  if (
    !stack ||
    (direction === 'back' ? stack.navIndex <= 0 : stack.navIndex >= stack.entries.length - 1)
  ) {
    return false
  }
  if (direction === 'back') {
    state.goBackEditor(context.worktreeId)
  } else {
    state.goForwardEditor(context.worktreeId)
  }
  return true
}
