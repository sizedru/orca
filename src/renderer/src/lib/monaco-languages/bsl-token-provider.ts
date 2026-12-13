import type * as Monaco from 'monaco-editor'
import { parsePluginGrammarArtifact } from '../../../../shared/plugins/artifacts/plugin-syntax-artifact'
import { INITIAL, type StateStack } from 'shiki/textmate'
import { loadOniguruma } from '../syntax-highlighting/oniguruma'
import { tokenizeLineWithinLimits } from '../syntax-highlighting/textmate-core'
import { compilePluginGrammar, onigLibrary } from './plugin-grammar-tokenization'

class TextMateTokenizerState implements Monaco.languages.IState {
  /** `ruleStack` is null once a line was skipped; the lines after it stay plain. */
  constructor(readonly ruleStack: StateStack | null) {}

  clone(): TextMateTokenizerState {
    return new TextMateTokenizerState(this.ruleStack?.clone() ?? null)
  }

  equals(other: Monaco.languages.IState): boolean {
    if (!(other instanceof TextMateTokenizerState)) {
      return false
    }
    // Why: structural equality is what lets Monaco stop re-tokenizing once an edit's states converge.
    return this.ruleStack && other.ruleStack
      ? this.ruleStack.equals(other.ruleStack)
      : this.ruleStack === other.ruleStack
  }
}

export async function createBslTokensProvider(): Promise<Monaco.languages.TokensProvider> {
  const [{ default: bsl }, { default: query }, engine] = await Promise.all([
    import('./textmate-grammars/bsl.tmLanguage.json?raw'),
    import('./textmate-grammars/bsl-query.tmLanguage.json?raw'),
    loadOniguruma()
  ])
  const grammarSource = parsePluginGrammarArtifact(bsl, 'source.bsl')
  const compiled = compilePluginGrammar(
    grammarSource.scopeName,
    [grammarSource, parsePluginGrammarArtifact(query, 'source.sdbl')],
    onigLibrary(engine)
  )
  if (!compiled) {
    throw new Error('Could not load BSL grammar')
  }
  const { grammar } = compiled
  const plain = (state: TextMateTokenizerState): Monaco.languages.ILineTokens => ({
    endState: state,
    tokens: [{ startIndex: 0, scopes: grammarSource.scopeName }]
  })
  const skipped = new TextMateTokenizerState(null)

  return {
    getInitialState() {
      return new TextMateTokenizerState(INITIAL)
    },
    tokenize(line, state) {
      const ruleStack = state instanceof TextMateTokenizerState ? state.ruleStack : INITIAL
      if (!ruleStack) {
        return plain(skipped)
      }
      const result = tokenizeLineWithinLimits(line, (text, timeLimitMs) =>
        grammar.tokenizeLine(text, ruleStack, timeLimitMs)
      )
      if (!result) {
        // Why: the line's end state is unknown, so continuing would color later lines from a guess.
        return plain(skipped)
      }

      return {
        endState: new TextMateTokenizerState(result.ruleStack),
        tokens: result.tokens.map((token) => ({
          startIndex: token.startIndex,
          // Use final TextMate scope: Monaco accepts one scope, while TextMate’s final stack entry is most specific.
          scopes: token.scopes.at(-1) ?? grammarSource.scopeName
        }))
      }
    }
  }
}
