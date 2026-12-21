import type { AgentSessionContextUsage } from '../../../shared/agent-session/conversation-context/agent-session-context-usage'
import type { StructuredAgentSessionEventSink } from '../../native-chat/agent-session-wire/journal-ingress/structured-agent-session-event-sink'
import type { BillingSlice } from '../../usage-pricing/turn-price-details'
import { SessionCostAccumulator } from '../../usage-pricing/session-cost-accumulator'
import {
  normalizeTurnTokenUsage,
  type NormalizedTurnTokens
} from '../../usage-pricing/token-usage-normalizer'
import { appendFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { getLogsDirectory } from '../../observability/logs-directory'
import { claudeRecord } from '../structured/journal/claude-structured-item-translation'

type ModelTotal = NormalizedTurnTokens & {
  cacheWrite5m?: number
  cacheWrite1h?: number
  webSearchRequests?: number
}

function count(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined
}

function claudeTokens(raw: unknown): ModelTotal | null {
  const tokens = normalizeTurnTokenUsage(raw)
  if (!tokens) {
    return null
  }
  const record = claudeRecord(raw)
  const creation = claudeRecord(record?.cache_creation)
  return {
    ...tokens,
    cacheWrite5m: count(
      record?.cacheCreationEphemeral5mInputTokens ?? creation?.ephemeral_5m_input_tokens
    ),
    cacheWrite1h: count(
      record?.cacheCreationEphemeral1hInputTokens ?? creation?.ephemeral_1h_input_tokens
    ),
    webSearchRequests: count(
      record?.webSearchRequests ?? claudeRecord(record?.server_tool_use)?.web_search_requests
    )
  }
}

function modelTotals(value: unknown): Map<string, ModelTotal> {
  const totals = new Map<string, ModelTotal>()
  for (const [id, raw] of Object.entries(claudeRecord(value) ?? {})) {
    const tokens = claudeTokens(raw)
    if (tokens) {
      totals.set(id, tokens)
    }
  }
  return totals
}

// Cache equality is only a heuristic for launches without resume metadata.
function sameTokens(left: NormalizedTurnTokens, right: NormalizedTurnTokens): boolean {
  return left.cacheRead === right.cacheRead && left.cacheWrite === right.cacheWrite
}

function logDisagreement(details: unknown): void {
  console.warn('[claude-result-cost] fresh-first-turn signals disagree', details)
  const dir = getLogsDirectory()
  const line = `${new Date().toISOString()} ${JSON.stringify(details)}\n`
  void mkdir(dir, { recursive: true })
    .then(() => appendFile(join(dir, 'cost-check.log'), line))
    .catch(() => {})
}

function shrank(current: NormalizedTurnTokens, previous: NormalizedTurnTokens): boolean {
  return (
    current.freshInput < previous.freshInput ||
    current.output < previous.output ||
    current.cacheRead < previous.cacheRead ||
    current.cacheWrite < previous.cacheWrite
  )
}

/**
 * Claude reports spend and per-model tokens as running totals for the process. A resumed or
 * forked process starts from the totals its transcript saved, so a process's first report is only
 * a baseline and its turn is priced from that turn's own usage; /clear restarts the totals.
 */
export class ClaudeResultCost {
  private readonly costs = new SessionCostAccumulator()
  private lastTotal: number | null = null
  private previousModels: Map<string, ModelTotal> | null = null
  private signalsDisagreed = false

  constructor(
    sink: Pick<StructuredAgentSessionEventSink, 'initialSessionCost'>,
    private readonly model: () => string | undefined,
    private readonly launchResumes: () => boolean | undefined = () => undefined
  ) {
    this.costs.bindJournal(sink)
    this.initialCost = sink.initialSessionCost
  }

  private readonly initialCost: StructuredAgentSessionEventSink['initialSessionCost']

  private isFreshFirstTurn(
    result: Record<string, unknown>,
    models: Map<string, ModelTotal>
  ): boolean {
    if (this.initialCost?.() !== null) {
      return false
    }
    const resumes = this.launchResumes()
    // Helpers, subagents and compaction can increase modelUsage beyond usage on a fresh launch.
    if (resumes === false) {
      return true
    }
    const turn = normalizeTurnTokenUsage(result.usage)
    const totals = [...models.values()]
    // `usage` covers only the main model; helper models (e.g. haiku) add extra modelUsage entries.
    const byTokens = turn !== null && totals.some((entry) => sameTokens(entry, turn))
    if (resumes === true && byTokens) {
      // Two independent signals disagree; stay conservative and surface it for follow-up.
      logDisagreement({
        launchResumesTranscript: resumes,
        tokensMatchTurn: byTokens,
        usage: turn,
        modelUsage: Object.fromEntries(models)
      })
      this.signalsDisagreed = true
      return false
    }
    return byTokens && resumes !== true
  }

  record(
    result: Record<string, unknown>,
    turnKey: string | undefined,
    at: number
  ): AgentSessionContextUsage | undefined {
    const model = this.model() ?? null
    const amount = result.total_cost_usd
    const models = modelTotals(result.modelUsage)
    const fresh = this.lastTotal === null && !!turnKey && this.isFreshFirstTurn(result, models)
    const reset = typeof amount === 'number' && this.lastTotal !== null && amount < this.lastTotal
    let reported: AgentSessionContextUsage | undefined
    if (typeof amount === 'number' && Number.isFinite(amount) && amount >= 0) {
      if (fresh) {
        reported =
          this.costs.recordCumulativeReported({
            turnKey,
            amount,
            currency: 'USD',
            capturedAt: at
          }) ?? reported
      } else if (this.lastTotal === null) {
        this.costs.adoptProcessTotal(amount)
        const cost = this.costs.currentSessionCost(at)
        reported = cost ? { cost } : undefined
      } else {
        if (reset) {
          this.costs.restartCumulativeReported()
        }
        if (turnKey) {
          reported =
            this.costs.recordCumulativeReported({
              turnKey,
              amount,
              currency: 'USD',
              capturedAt: at
            }) ?? reported
        }
      }
      this.lastTotal = amount
    }

    const previous = this.previousModels
    const slices: BillingSlice[] = []
    const turn = claudeTokens(result.usage)
    if ((previous || fresh || reset) && models.size > 0) {
      const restarted =
        reset ||
        [...models].some(([id, current]) => {
          const before = previous?.get(id)
          return before !== undefined && shrank(current, before)
        })
      for (const [id, current] of models) {
        const before = restarted ? undefined : previous?.get(id)
        const tokens = before
          ? normalizeTurnTokenUsage({
              inputTokens: current.freshInput - before.freshInput,
              outputTokens: current.output - before.output,
              cachedReadTokens: current.cacheRead - before.cacheRead,
              cachedWriteTokens: current.cacheWrite - before.cacheWrite
            })
          : current
        if (!tokens) {
          continue
        }
        const delta = (key: 'cacheWrite5m' | 'cacheWrite1h' | 'webSearchRequests') => {
          const value = current[key]
          const prior = before?.[key] ?? 0
          return value !== undefined && value >= prior ? value - prior : undefined
        }
        const primary = id.split('[')[0] === model?.split('[')[0]
        const matchingTurn =
          turn && (primary || models.size === 1) && tokens.cacheWrite === turn.cacheWrite
            ? turn
            : null
        const slice = {
          model: id,
          tokens,
          cacheWrite5m: delta('cacheWrite5m') ?? matchingTurn?.cacheWrite5m,
          cacheWrite1h: delta('cacheWrite1h') ?? matchingTurn?.cacheWrite1h,
          webSearchRequests:
            delta('webSearchRequests') ?? (models.size === 1 ? turn?.webSearchRequests : undefined)
        }
        if (primary) {
          slices.push(slice)
        } else {
          slices.unshift(slice)
        }
      }
    } else if (turn) {
      slices.push({
        model,
        tokens: turn,
        cacheWrite5m: turn.cacheWrite5m,
        cacheWrite1h: turn.cacheWrite1h,
        webSearchRequests: turn.webSearchRequests
      })
    }
    if (models.size > 0) {
      this.previousModels = models
    }
    if (!turnKey) {
      return undefined
    }
    const usage =
      this.costs.recordTurnTokens({
        turnKey,
        slices,
        capturedAt: at,
        accumulateSteps: true,
        capturePrices: true
      }) ?? reported
    const flagged = this.signalsDisagreed
    this.signalsDisagreed = false
    return flagged && usage?.turnCost
      ? { ...usage, turnCost: { ...usage.turnCost, check: true } }
      : usage
  }
}
