import type * as Monaco from 'monaco-editor'

export function registerBslLanguage(monaco: typeof Monaco): void {
  if (monaco.languages.getLanguages().some((language) => language.id === 'bsl')) {
    return
  }
  monaco.languages.register({
    id: 'bsl',
    extensions: ['.bsl', '.os'],
    aliases: ['BSL', '1C', '1С']
  })
  monaco.languages.registerTokensProviderFactory('bsl', {
    create: async () => (await import('./bsl-token-provider')).createBslTokensProvider()
  })
}
