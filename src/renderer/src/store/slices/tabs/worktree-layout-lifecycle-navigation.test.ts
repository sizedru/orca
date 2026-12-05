import { describe, expect, it } from 'vitest'
import { removeWorktreeLayout } from './worktree-layout-lifecycle'
import { createEditorStore } from '../editor/editor-slice-test-harness'

describe('worktree layout editor navigation cleanup', () => {
  it('prunes history for kept-surface editor files removed from a surviving worktree', () => {
    const store = createEditorStore()
    const worktreeId = 'wt-1'
    const previous = '/repo/previous.ts'
    const removed = {
      id: '/repo/removed.ts',
      filePath: '/repo/removed.ts',
      relativePath: 'removed.ts',
      worktreeId,
      language: 'typescript',
      isDirty: false,
      mode: 'edit' as const
    }
    const remaining = {
      id: '/repo/remaining.ts',
      filePath: '/repo/remaining.ts',
      relativePath: 'remaining.ts',
      worktreeId,
      language: 'typescript',
      isDirty: false,
      mode: 'edit' as const
    }
    const position = (lineNumber: number) => ({ lineNumber, column: 1 })
    store.setState({
      activeWorktreeId: worktreeId,
      openFiles: [removed, remaining],
      activeFileId: removed.id,
      activeFileIdByWorktree: { [worktreeId]: removed.id },
      activeTabId: null,
      activeTabIdByWorktree: {},
      activeTabType: 'editor',
      activeTabTypeByWorktree: { [worktreeId]: 'editor' },
      activeBrowserTabId: null,
      activeBrowserTabIdByWorktree: {},
      activeGroupIdByWorktree: {},
      browserTabsByWorktree: {},
      groupsByWorktree: {},
      layoutByWorktree: {},
      tabsByWorktree: {},
      unifiedTabsByWorktree: {},
      tabBarOrderByWorktree: {},
      terminalLayoutsByTabId: {},
      ptyIdsByTabId: {},
      recentlyClosedEditorTabsByWorktree: {},
      recentlyClosedTabKindsByWorktree: {},
      editorNavigationHistoryByWorktree: {
        [worktreeId]: {
          entries: [
            { path: previous, position: position(1) },
            { path: removed.filePath, position: position(2) },
            { path: remaining.filePath, position: position(3) }
          ],
          navIndex: 2
        }
      }
    })

    const patch = removeWorktreeLayout(store.getState(), {
      worktreeIds: new Set(),
      tabIds: new Set(),
      activeFileCleared: false,
      kept: {
        worktreeIds: new Set([worktreeId]),
        terminalTabIds: new Set(),
        fileIds: new Set([removed.id]),
        browserTabIds: new Set(),
        unifiedTabIds: new Set()
      }
    })

    expect(patch.openFiles.map((file) => file.id)).toEqual([remaining.id])
    expect(patch.editorNavigationHistoryByWorktree[worktreeId]).toEqual({
      entries: [{ path: previous, position: position(1) }],
      navIndex: 0
    })
  })
})
