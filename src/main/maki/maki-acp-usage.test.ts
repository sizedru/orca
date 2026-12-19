import { appendFile, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { AcpContextTimeline } from '../acp/timeline/acp-context-usage'
import { makiTurnUsageSource } from './maki-acp-usage'

let dir: string
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'orca-maki-usage-'))
})
afterEach(() => rm(dir, { recursive: true, force: true }))

const meta = (input: number, output: number, cacheRead: number): string =>
  `${JSON.stringify({
    t: 'meta',
    title: 'Chat',
    token_usage: {
      input_tokens: input,
      output_tokens: output,
      cache_creation_input_tokens: 0,
      cache_read_input_tokens: cacheRead
    },
    updated_at: 1
  })}\n`

it('bills a resumed session only the tokens its late save adds, beside the reported cost', async () => {
  const file = join(dir, 'session.jsonl')
  await writeFile(file, `{"t":"header"}\n${meta(1000, 100, 5000)}`)
  const source = makiTurnUsageSource(dir)
  await source.seed('session')

  const timeline = new AcpContextTimeline()
  timeline.bindCost({ initialSessionCost: () => null }, () => 'mixroute/MiniMax-M3')
  timeline.recordUpdate({ used: 10, size: 100, cost: { amount: 0.17, currency: 'USD' } }, 1, {
    turn: 'turn'
  })
  const attaching = source.attach('session', { stopReason: 'end_turn' })
  // A long transcript line after the totals must not hide them.
  await appendFile(file, `${meta(1300, 140, 9000)}{"t":"msg","d":"${'x'.repeat(200_000)}"}\n`)
  const [event] = timeline.promptResult(await attaching, 2, {}, 'thread', 'turn')

  expect(event).toMatchObject({
    usage: {
      cost: { amount: 0.17, source: 'reported' },
      turnCost: {
        amount: 0.17,
        source: 'reported',
        model: 'mixroute/MiniMax-M3',
        tokens: { freshInput: 300, output: 40, cacheRead: 4000, cacheWrite: 0 }
      }
    }
  })
})
