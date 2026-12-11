import { afterEach, describe, expect, it, vi } from 'vitest'
import { createEditorStore } from '../editor-slice-test-harness'

vi.mock('@/runtime/files/metadata/runtime-file-metadata-client', () => ({
  statRuntimePath: async () => ({ isDirectory: false })
}))

async function click(rawHref: string) {
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    callback(0)
    return 1
  })
  const store = createEditorStore()
  await store.getState().activateMarkdownLink(rawHref, {
    sourceFilePath: '/repo/docs/index.md',
    worktreeId: 'wt-1',
    worktreeRoot: '/repo',
    runtimeEnvironmentId: null,
    sourceOwner: { kind: 'local' }
  })
  return store.getState()
}

afterEach(() => vi.unstubAllGlobals())

describe('activateMarkdownLink', () => {
  it.each([
    ['guide.md#install', '/repo/docs/guide.md'],
    ['../../notes/guide.md#install', '/notes/guide.md']
  ])('opens %s as a file and schedules its heading anchor', async (href, filePath) => {
    const state = await click(href)

    expect(state.openFiles).toContainEqual(expect.objectContaining({ filePath, mode: 'edit' }))
    expect(state.pendingMarkdownAnchor).toEqual({ fileId: filePath, anchor: 'install' })
    expect(state.pendingEditorReveal).toBeNull()
  })

  it.each([
    ['guide.md#L10', '/repo/docs/guide.md'],
    ['../../notes/guide.md#L10', '/notes/guide.md']
  ])('keeps the %s line fragment on the source editor reveal', async (href, filePath) => {
    const state = await click(href)

    expect(state.pendingMarkdownAnchor).toBeNull()
    expect(state.pendingEditorReveal).toMatchObject({ filePath, line: 10, column: 1 })
    expect(state.markdownViewMode[filePath]).toBe('source')
  })

  it.each([
    ['guide.md', '/repo/docs/guide.md'],
    ['data.json#install', '/repo/docs/data.json']
  ])('opens %s as a plain file with no anchor', async (href, filePath) => {
    const state = await click(href)

    expect(state.openFiles).toContainEqual(expect.objectContaining({ filePath, mode: 'edit' }))
    expect(state.pendingMarkdownAnchor).toBeNull()
    expect(state.pendingEditorReveal).toBeNull()
  })
})
