import { expect, it } from 'vitest'
import { AcpContextTimeline } from '../../../acp/timeline/acp-context-usage'
import { CodexTurnCost } from '../../../codex/structured/journal/codex-turn-cost'
import type { AgentSessionContextUsage } from '../../../../shared/agent-session/conversation-context/agent-session-context-usage'
import { writeAgentJournalTurnRow } from '../../agent-session-timeline/agent-journal-turn-row-revision'
import { providerTimelineSink } from '../../agent-session-timeline/provider-timeline-plan'
import {
  createDeferredStructuredAgentSessionEventSink,
  type StructuredAgentSessionEventSink
} from '../journal-ingress/structured-agent-session-event-sink'
import {
  fixture,
  journals,
  SESSION
} from '../publication/subscribers/testing/structured-agent-session-subscriber-contract.test-fixture'
import { bindAttachedEventSink } from './structured-agent-session-attach-publish'
import type { StructuredAgentSessionAttachContext } from './structured-agent-session-attach-context'

type Usage = AgentSessionContextUsage | null | undefined
type Meter = (sink: StructuredAgentSessionEventSink) => (run: number) => Usage

const noop = (): void => {}
const context = {
  subscribers: { publish: noop, contextUsage: { publish: noop }, liveTextReaders: () => null },
  sessions: { observeSettledTurns: () => noop }
} as unknown as StructuredAgentSessionAttachContext

function acpMeter(update: (run: number) => object): Meter {
  return (sink) => {
    const timeline = new AcpContextTimeline()
    timeline.bindCost(providerTimelineSink(sink)!)
    return (run) => {
      const [event] = timeline.recordUpdate({ used: 1000, size: 400_000, ...update(run) }, run, {
        turn: `turn-${run}`
      })
      return event?.type === 'context.usage' ? event.usage : undefined
    }
  }
}

// 100k fresh gpt-5.1 input tokens at the built-in $1.25/M rate cost $0.125.
const tokens = { inputTokens: 100_000, outputTokens: 0, cachedInputTokens: 0, totalTokens: 100_000 }
const meters: [string, Meter, number[]][] = [
  [
    'priced ACP steps',
    acpMeter(() => ({ _meta: { orcaStepUsage: { model: 'gpt-5.1', ...tokens } } })),
    [0.125, 0.25, 0.375]
  ],
  [
    'an ACP total the agent continues',
    acpMeter((run) => ({ cost: { amount: run * 0.5, currency: 'USD' } })),
    [0.5, 1, 1.5]
  ],
  [
    'an ACP total the agent restarts',
    acpMeter((run) => ({ cost: { amount: [0.5, 0.25, 0.125][run - 1], currency: 'USD' } })),
    [0.5, 0.75, 0.875]
  ],
  [
    'Codex usage',
    (sink) => {
      const cost = new CodexTurnCost(sink, () => 'gpt-5.1')
      return (run) =>
        cost.record({ tokenUsage: { total: tokens, last: tokens } }, `turn-${run}`, run)
    },
    [0.125, 0.25, 0.375]
  ]
]

it.each(meters)('keeps the session cost across restarts: %s', async (_name, meter, expected) => {
  const journal = await journals.open({
    identity: {
      sessionId: SESSION,
      workspaceId: 'workspace-1',
      hostId: 'local',
      agent: 'codex',
      providerHandle: null
    },
    stateDirectory: fixture.root
  })
  const saved: (number | undefined)[] = []
  for (const fence of [1, 2, 3]) {
    const eventSink = createDeferredStructuredAgentSessionEventSink({
      sessionId: SESSION,
      logger: { warn: noop, error: noop }
    })
    const record = meter(eventSink.sink)
    await bindAttachedEventSink(context, SESSION, { eventSink, journal, fence })
    // A client reattaching to the live child before its first spend binds the same sink again.
    await bindAttachedEventSink(context, SESSION, { eventSink, journal, fence })
    const usage = record(fence)
    writeAgentJournalTurnRow(
      eventSink.sink,
      { identity: { provider: 'orca', clientMessageId: `turn-${fence}` } },
      {
        lifecycle: { kind: 'turn', turnId: `turn-${fence}`, state: 'completed' },
        ...(usage ? { contextUsage: usage } : {})
      },
      { publish: true }
    )
    expect(await eventSink.drained()).toEqual({ ok: true })
    saved.push((await journal.reads.contextUsage({ includeCost: true })).cost?.amount)
    eventSink.close()
  }
  expect(saved).toEqual(expected)
})
