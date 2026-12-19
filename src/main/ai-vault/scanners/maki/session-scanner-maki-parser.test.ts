import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { parseMakiSessionFile } from './session-scanner-maki-parser'

const roots: string[] = []
afterEach(async () => {
  await Promise.all(roots.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

it('reads a Maki session: its saved title, words, folder, model and running token totals', async () => {
  const root = await mkdtemp(join(tmpdir(), 'orca-maki-'))
  roots.push(root)
  const path = join(root, 'Ci9vcMPJV5eknAcyb8fqA.jsonl')
  const lines = [
    {
      t: 'header',
      v: 3,
      id: 'Ci9vcMPJV5eknAcyb8fqA',
      model: 'openrouter/x/y',
      cwd: '/repo',
      created_at: 1_797_630_394
    },
    {
      t: 'msg',
      d: {
        role: 'user',
        created_at: 1_797_630_395_000,
        content: [{ type: 'text', text: 'Look at the project' }]
      }
    },
    {
      t: 'msg',
      d: {
        role: 'assistant',
        created_at: 1_797_630_396_000,
        content: [
          { type: 'thinking', thinking: 'hidden' },
          { type: 'tool_use', id: 'a', name: 'list', input: {} }
        ]
      }
    },
    {
      t: 'msg',
      d: {
        role: 'user',
        created_at: 1_797_630_397_000,
        content: [{ type: 'tool_result', tool_use_id: 'a', content: 'src/' }]
      }
    },
    {
      t: 'msg',
      d: {
        role: 'user',
        kind: 'context_update',
        created_at: 1_797_630_398_000,
        content: [{ type: 'text', text: '<context-update>' }]
      }
    },
    {
      t: 'msg',
      d: {
        role: 'assistant',
        created_at: 1_797_630_399_000,
        content: [{ type: 'text', text: 'It is a Go tunnel.' }]
      }
    },
    {
      t: 'meta',
      title: 'Renamed review',
      updated_at: 1_797_630_400,
      token_usage: {
        input_tokens: 10,
        output_tokens: 5,
        cache_creation_input_tokens: 2,
        cache_read_input_tokens: 3
      }
    }
  ]
  await writeFile(path, `${lines.map((line) => JSON.stringify(line)).join('\n')}\n`)

  const session = await parseMakiSessionFile(
    { path, mtimeMs: 1_797_630_400_000, modifiedAt: '2026-12-18T21:46:40.000Z' },
    'darwin'
  )

  expect(session).toMatchObject({
    agent: 'maki',
    sessionId: 'Ci9vcMPJV5eknAcyb8fqA',
    title: 'Renamed review',
    cwd: '/repo',
    model: 'openrouter/x/y',
    messageCount: 2,
    totalTokens: 20
  })
})
