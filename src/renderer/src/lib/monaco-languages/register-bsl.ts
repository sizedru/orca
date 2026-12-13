import type * as Monaco from 'monaco-editor'
import type { LanguageRegistration } from 'shiki/core'
import { registerTextMateLanguage } from './textmate-language-registration'

type MonacoModule = typeof Monaco

export async function loadBslTextMateGrammars(): Promise<LanguageRegistration[]> {
  const [{ default: bsl }, { default: query }] = await Promise.all([
    import('./textmate-grammars/bsl.tmLanguage.json'),
    import('./textmate-grammars/bsl-query.tmLanguage.json')
  ])
  // BSL embeds the query grammar through its `source.sdbl` scope.
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: TextMate fills grammar fields that Shiki's registration type requires.
  return [bsl, query] as unknown as LanguageRegistration[]
}

export function registerBslLanguage(monaco: MonacoModule): void {
  registerTextMateLanguage(monaco, {
    language: {
      id: 'bsl',
      extensions: ['.bsl', '.os'],
      aliases: ['BSL', '1C', '1С']
    },
    loadGrammar: loadBslTextMateGrammars
  })
}
