import { describe, expect, it } from 'vitest'
import { createEditorStore } from '../editor-slice-test-harness'
import { withEditorNavigationOpen } from './editor-navigation-open-state'

const position = (lineNumber: number) => ({ lineNumber, column: 1 })

describe('editor navigation preview replacement', () => {
  it('records the destination after removing the replaced preview from history', () => {
    const store = createEditorStore()
    const previousPath = '/repo/previous.ts'
    const previewPath = '/repo/preview.ts'
    const targetPath = '/repo/target.ts'
    const preview = {
      id: previewPath,
      filePath: previewPath,
      relativePath: 'preview.ts',
      worktreeId: 'wt-1',
      language: 'typescript',
      isDirty: false,
      isPreview: true,
      mode: 'edit' as const
    }
    store.setState({ openFiles: [preview] })
    store.getState().recordEditorNavigation('wt-1', previousPath, position(1))
    store.getState().recordEditorNavigation('wt-1', previewPath, position(2))
    store.setState({
      openFile: (file, options) => {
        const current = store.getState()
        const opened = { ...file, id: file.filePath, isDirty: false }
        const patch = withEditorNavigationOpen(
          current,
          file,
          options,
          { openFiles: [opened] },
          false
        )
        store.setState(patch)
        return opened.id
      }
    })

    store.getState().navigateTo('wt-1', targetPath, position(9), { reveal: false })

    const history = store.getState().editorNavigationHistoryByWorktree['wt-1']
    expect(history.entries).toEqual([
      { path: previousPath, position: position(1) },
      { path: targetPath, position: position(9) }
    ])
    expect(history.navIndex).toBe(1)
  })
})
