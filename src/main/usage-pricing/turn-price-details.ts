import type {
  AgentSessionPricePart,
  AgentSessionTurnTokens
} from '../../shared/agent-session/conversation-context/agent-session-context-usage'
import type { ModelPricingRate } from './models-dev-catalog'
import type { NormalizedTurnTokens } from './token-usage-normalizer'

type BillingOptions = {
  // Only a single request can select a context tier.
  requestInput?: number
  cacheWrite5m?: number
  cacheWrite1h?: number
  webSearchRequests?: number
}

export type BillingSlice = BillingOptions & {
  model: string | null | undefined
  tokens: NormalizedTurnTokens
}

export function pricePart(
  model: string,
  tokens: AgentSessionTurnTokens,
  rate: ModelPricingRate | null,
  options: BillingOptions = {}
): AgentSessionPricePart {
  const { freshInput, output, cacheRead, cacheWrite } = tokens
  const tier = rate?.contextTiers?.find((t) => (options.requestInput ?? 0) > t.aboveTokens)
  const prices = tier ?? rate
  const hourly = options.cacheWrite1h ?? 0
  const short = options.cacheWrite5m ?? 0
  const valid = hourly + short <= cacheWrite
  return {
    model,
    tokens: { freshInput, output, cacheRead, cacheWrite },
    cacheWrite5m: valid ? short : 0,
    cacheWrite1h: valid ? hourly : 0,
    webSearchRequests: options.webSearchRequests ?? 0,
    rates:
      rate && prices
        ? {
            provider: rate.provider,
            modelKey: rate.modelKey,
            aboveTokens: tier?.aboveTokens ?? 0,
            input: prices.inputPerMillionUsd,
            output: prices.outputPerMillionUsd,
            cacheRead: prices.cacheReadPerMillionUsd,
            cacheWrite: prices.cacheWritePerMillionUsd,
            ...(options.cacheWrite1h !== undefined
              ? { cacheWrite1h: prices.inputPerMillionUsd * 2 }
              : {}),
            ...(options.webSearchRequests !== undefined ? { webSearchUsd: 0.01 } : {})
          }
        : null
  }
}

export function mergePriceParts(
  previous: AgentSessionPricePart[],
  additions: AgentSessionPricePart[]
): AgentSessionPricePart[] {
  const parts = [...previous]
  for (const part of additions) {
    const index = parts.findIndex(
      (p) => p.model === part.model && JSON.stringify(p.rates) === JSON.stringify(part.rates)
    )
    if (index === -1) {
      parts.push(part)
      continue
    }
    const current = parts[index]
    parts[index] = {
      ...current,
      tokens: {
        freshInput: current.tokens.freshInput + part.tokens.freshInput,
        output: current.tokens.output + part.tokens.output,
        cacheRead: current.tokens.cacheRead + part.tokens.cacheRead,
        cacheWrite: current.tokens.cacheWrite + part.tokens.cacheWrite
      },
      cacheWrite5m: current.cacheWrite5m + part.cacheWrite5m,
      cacheWrite1h: current.cacheWrite1h + part.cacheWrite1h,
      webSearchRequests: current.webSearchRequests + part.webSearchRequests
    }
  }
  return parts
}

export function totalPriceUsd(parts: readonly AgentSessionPricePart[]): number | null {
  let total = 0
  for (const { tokens, cacheWrite1h, webSearchRequests, rates } of parts) {
    if (!rates || cacheWrite1h > tokens.cacheWrite) {
      return null
    }
    total +=
      (tokens.freshInput * rates.input +
        tokens.output * rates.output +
        tokens.cacheRead * rates.cacheRead +
        (tokens.cacheWrite - cacheWrite1h) * rates.cacheWrite +
        cacheWrite1h * (rates.cacheWrite1h ?? rates.cacheWrite)) /
        1_000_000 +
      webSearchRequests * (rates.webSearchUsd ?? 0)
  }
  return Math.round(total * 1e9) / 1e9
}
