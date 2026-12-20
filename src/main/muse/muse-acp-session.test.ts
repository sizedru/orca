import { appendFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { AcpScriptedAgent } from '../acp/process/testing/acp-scripted-agent.test-support'
import type { AcpStructuredConnection } from '../acp/process/acp-structured-connection'
import { AcpSessionRuntime } from '../acp/protocol/acp-session-runtime'
import { AcpTimelineTranslator } from '../acp/timeline/acp-timeline-translator'
import { acpLaunchSpecFor } from '../acp/launch/acp-launch-registry'
import { AcpStructuredOptions } from '../acp/options/acp-structured-options'
import { acpCatalogModels } from '../acp/options/acp-catalog-models'
import { acpLaunchLineModel } from '../acp/launch/acp-launch-line-model'
import { wrapMuseAcpConnectionWithUsage } from './muse-acp-connection'
import { MuseSessionUsageTailer } from './muse-acp-usage-tailer'

const sessionId = '01a20b05-73eb-7922-b54f-187e99bdaa84'
const workspace = { cwd: '/workspace', mcpServers: [] }
const model = {
  id: 'model',
  name: 'Model',
  category: 'model',
  type: 'select',
  currentValue: 'muse-wonder-1.0',
  options: [{ value: 'muse-wonder-1.0', name: 'muse-wonder-1.0' }]
}

function museSession() {
  const spec = acpLaunchSpecFor('muse')
  if (!spec) {
    throw new Error('Muse ACP is unavailable')
  }
  const agent = new AcpScriptedAgent()
  const runtime = new AcpSessionRuntime(agent.stdout, agent.stdin, {
    clientCapabilities: spec.dialect.clientCapabilities
  })
  agent.on('initialize', (frame) =>
    agent.reply(frame, {
      protocolVersion: 1,
      agentCapabilities: { loadSession: true, sessionCapabilities: { resume: {} } },
      authMethods: [{ id: 'muse-login', name: 'Log in to Muse' }]
    })
  )
  return { agent, runtime, spec }
}

describe('Muse ACP session', () => {
  it('forwards only valid sandbox network options', () => {
    const spec = acpLaunchSpecFor('muse')!
    expect(
      spec.userLaunchArgs?.(['--disable-sandbox', '--sandbox-network', 'enabled'], {})
    ).toEqual(['--sandbox-network', 'enabled'])
    expect(spec.userLaunchArgs?.(['--sandbox-network=proxy-only'], {})).toEqual([
      '--sandbox-network',
      'proxy-only'
    ])
    expect(spec.userLaunchArgs?.(['--sandbox-network', '--disable-sandbox'], {})).toEqual([])
  })
  it('lists the contributor model for a fresh launch without passing ordinary models on the command line', async () => {
    const { agent, runtime, spec } = museSession()
    agent.on('session/new', (frame) => agent.reply(frame, { sessionId, configOptions: [model] }))
    try {
      const session = await runtime.start(workspace)
      const options = new AcpStructuredOptions(spec.dialect)
      options.adoptSession(session.response, 'new')
      const catalog = acpCatalogModels(spec.dialect, options)
      expect(catalog.map((entry) => entry.id)).toEqual([
        'muse-wonder-1.0',
        'muse-wonder-1.0-contributor'
      ])
      expect(options.read().models.map((entry) => entry.id)).toEqual(['muse-wonder-1.0'])
      expect(
        spec.args({
          fullAccess: false,
          pluginDirs: [],
          model: acpLaunchLineModel(spec, catalog[1]?.id)
        })
      ).toEqual(['acp', '--model', 'muse-wonder-1.0-contributor'])
      expect(acpLaunchLineModel(spec, catalog[0]?.id)).toBeUndefined()
    } finally {
      runtime.close()
      agent.close()
    }
  })

  it('maps the loaded model, streamed answer and tool output, and permits a prompt after cancellation', async () => {
    const { agent, runtime, spec } = museSession()
    const timeline = new AcpTimelineTranslator({ sessionId, dialect: spec.dialect })
    const events: ReturnType<typeof timeline.sessionEvent> = []
    runtime.subscribe((event) => events.push(...timeline.sessionEvent(event, 2)))
    agent.on('session/load', (frame) => agent.reply(frame, { configOptions: [model] }))
    try {
      const session = await runtime.start({ ...workspace, sessionId })
      const options = new AcpStructuredOptions(spec.dialect)
      options.adoptSession(session.response, 'loaded')
      expect(session.kind).toBe('load')
      expect(options.read().current.model).toBe('muse-wonder-1.0')

      timeline.openPrompt('cancelled-prompt', 1)
      agent.on('session/prompt', (frame) =>
        agent.on('session/cancel', () => agent.reply(frame, { stopReason: 'cancelled' }))
      )
      const cancelled = runtime.prompt([{ type: 'text', text: 'Wait.' }])
      await runtime.cancel()
      const result = await cancelled
      expect(result.stopReason).toBe('cancelled')
      timeline.promptResult('cancelled-prompt', result, 3, 'stop')

      timeline.openPrompt('follow-up', 4)
      agent.on('session/prompt', (frame) => {
        const update = (update: unknown) => agent.notify('session/update', { sessionId, update })
        update({ sessionUpdate: 'tool_call', toolCallId: 'probe', title: 'Read', kind: 'read' })
        update({
          sessionUpdate: 'tool_call_update',
          toolCallId: 'probe',
          status: 'completed',
          content: [{ type: 'content', content: { type: 'text', text: 'read result' } }]
        })
        for (const text of ['Muse', ' reply']) {
          update({
            sessionUpdate: 'agent_message_chunk',
            messageId: 'reply-1',
            content: { type: 'text', text }
          })
        }
        agent.reply(frame, { stopReason: 'end_turn' })
      })
      await expect(runtime.prompt([{ type: 'text', text: 'Follow up.' }])).resolves.toMatchObject({
        stopReason: 'end_turn'
      })
      expect(
        events.flatMap((event) => (event.type === 'text.delta' ? [event.text] : [])).join('')
      ).toBe('Muse reply')
      expect(events).toContainEqual(
        expect.objectContaining({
          type: 'item.close',
          body: expect.objectContaining({
            kind: 'tool-call',
            state: 'completed',
            output: expect.objectContaining({ head: 'read result' })
          })
        })
      )
    } finally {
      runtime.close()
      timeline.dispose()
      agent.close()
    }
  })

  it('reports the observed sign-in refusal without starting a device login', async () => {
    const { agent, runtime } = museSession()
    agent.on('session/new', (frame) =>
      agent.fail(frame, -32000, 'log in to Muse before opening a session')
    )
    try {
      await expect(runtime.start(workspace)).rejects.toMatchObject({
        message: 'log in to Muse before opening a session',
        authMethods: [{ id: 'muse-login', name: 'Log in to Muse' }]
      })
      expect(agent.frames.map((frame) => frame.method)).toEqual(['initialize', 'session/new'])
    } finally {
      runtime.close()
      agent.close()
    }
  })

  it('tails post-load model_completed records from session.jsonl and subtracts cached input tokens', async () => {
    const root = await mkdtemp(join(tmpdir(), 'orca-muse-usage-'))
    const sessionsDir = join(root, 'muse', 'sessions')
    const sessionDir = join(sessionsDir, '2026', '08', '17', sessionId)
    const mainLog = join(sessionDir, 'session.jsonl')
    const subagentLog = join(sessionDir, 'subagent', 'child-1', 'session.jsonl')
    const { agent, runtime, spec } = museSession()
    const tailer = new MuseSessionUsageTailer(sessionsDir)
    const wrapped = wrapMuseAcpConnectionWithUsage(
      runtime as unknown as AcpStructuredConnection,
      tailer
    )
    const timeline = new AcpTimelineTranslator({ sessionId, dialect: spec.dialect })
    timeline.context.bindCost({ initialSessionCost: () => null }, () => 'claude-sonnet-4-5')
    agent.on('session/load', (frame) => agent.reply(frame, { configOptions: [model] }))

    const completedLine = (
      sequence: number,
      modelId: string,
      usage: Record<string, number>
    ): string =>
      `${JSON.stringify({
        sequence,
        payload_type: 'runtime.session',
        payload: { event: { kind: 'model_completed', model: modelId, usage } }
      })}\n`

    try {
      await mkdir(join(sessionDir, 'subagent', 'child-1'), { recursive: true })
      // Pre-load history (sequence 10) must be seeded and never billed on the next turn.
      await writeFile(
        mainLog,
        completedLine(10, 'claude-sonnet-4-5', {
          input_tokens: 100_000,
          output_tokens: 5_000,
          cache_read_tokens: 80_000,
          cache_write_tokens: 0
        })
      )
      await wrapped.start({ ...workspace, sessionId })

      timeline.openPrompt('turn-1', 1)
      agent.on('session/prompt', async (frame) => {
        await appendFile(
          mainLog,
          completedLine(11, 'claude-sonnet-4-5', {
            input_tokens: 50_000,
            output_tokens: 1_000,
            cache_read_tokens: 40_000,
            cache_write_tokens: 2_000,
            cached_tokens: 40_000
          })
        )
        await appendFile(
          subagentLog,
          completedLine(1, 'claude-sonnet-4-5', {
            input_tokens: 10_000,
            output_tokens: 500,
            cache_read_tokens: 8_000,
            cache_write_tokens: 0
          })
        )
        agent.reply(frame, { stopReason: 'end_turn' })
      })

      const response = await wrapped.prompt([{ type: 'text', text: 'Run turn.' }])
      const events = timeline.promptResult('turn-1', response, 2)
      const usageEvent = events.find((event) => event.type === 'context.usage')
      expect(usageEvent).toMatchObject({
        type: 'context.usage',
        usage: {
          cost: { source: 'openrouter', currency: 'USD' },
          turnCost: {
            source: 'openrouter',
            currency: 'USD',
            model: 'claude-sonnet-4-5',
            tokens: {
              // (50_000 - 40_000 - 2_000) + (10_000 - 8_000) = 10_000 fresh input tokens
              freshInput: 10_000,
              output: 1_500,
              cacheRead: 48_000,
              cacheWrite: 2_000
            }
          }
        }
      })
      expect(
        usageEvent?.type === 'context.usage' ? usageEvent.usage.turnCost?.amount : null
      ).toBeGreaterThan(0)
    } finally {
      runtime.close()
      timeline.dispose()
      agent.close()
      await rm(root, { recursive: true, force: true })
    }
  })
})
