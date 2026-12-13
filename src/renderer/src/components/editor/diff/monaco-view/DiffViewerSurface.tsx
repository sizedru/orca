import React from 'react'
import { DiffEditor, type DiffOnMount } from '@monaco-editor/react'
import type { editor } from 'monaco-editor'
import type { LargeDiffRenderLimit } from '../../../../../../shared/source-control/diff/large-diff-render-limit'
import { LargeDiffFallback } from '../large-files/LargeDiffFallback'
import { getDiffViewerLargeDiffSaveAction } from '../large-files/diff-viewer-large-diff-save-action'
import { wholeFileDiffTintClass } from './whole-file-diff-tint'
import { useTranslate } from '@/i18n/use-translate'

type DiffViewerSurfaceProps = {
  relativePath: string
  originalContent: string
  modifiedContent: string
  language: string
  monacoTheme: string
  renderLimit: LargeDiffRenderLimit
  editable?: boolean
  onSave?: (content: string) => void
  largeDiffSaveContentAvailable?: boolean
  onMount: DiffOnMount
  modelPaths: { originalModelPath: string; modifiedModelPath: string }
  editorOptions: editor.IDiffEditorConstructionOptions
}

export function DiffViewerSurface({
  relativePath,
  originalContent,
  modifiedContent,
  language,
  monacoTheme,
  renderLimit,
  editable,
  onSave,
  largeDiffSaveContentAvailable,
  onMount,
  modelPaths,
  editorOptions
}: DiffViewerSurfaceProps): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="flex-1 min-h-0 relative">
      {renderLimit.limited ? (
        <LargeDiffFallback
          filePath={relativePath}
          renderLimit={renderLimit}
          action={getDiffViewerLargeDiffSaveAction(
            {
              editable,
              modifiedContent,
              onSave,
              saveContentAvailable: largeDiffSaveContentAvailable
            },
            t
          )}
        />
      ) : (
        <DiffEditor
          height="100%"
          className={wholeFileDiffTintClass(originalContent, modifiedContent)}
          language={language}
          original={originalContent}
          modified={modifiedContent}
          theme={monacoTheme}
          onMount={onMount}
          originalModelPath={modelPaths.originalModelPath}
          modifiedModelPath={modelPaths.modifiedModelPath}
          keepCurrentOriginalModel
          keepCurrentModifiedModel
          options={editorOptions}
        />
      )}
    </div>
  )
}
