import { expect, it } from 'vitest'
import { indexModelsDevCatalog, lookupModelInCatalog } from './models-dev-catalog'

it('finds the base catalog price for Grok Build and OpenCode free model IDs', () => {
  const catalog = indexModelsDevCatalog({
    openrouter: {
      models: {
        'x-ai/grok-4.7': { cost: { input: 2, output: 6 } },
        'tencent/hy4-flash': { cost: { input: 0.07, output: 0.281 } }
      }
    },
    opencode: {
      models: {
        'hy4-flash-free': { cost: { input: 0, output: 0 } },
        'big-pickle': { cost: { input: 0, output: 0 } }
      }
    }
  })

  expect(lookupModelInCatalog(catalog, 'grok-4.7-build')?.modelKey).toBe('x-ai/grok-4.7')
  expect(lookupModelInCatalog(catalog, 'grok-4.7-build-fast')?.modelKey).toBe('x-ai/grok-4.7')
  expect(lookupModelInCatalog(catalog, 'opencode/hy4-flash-free')?.modelKey).toBe(
    'tencent/hy4-flash'
  )
  expect(lookupModelInCatalog(catalog, 'opencode/big-pickle')).toBeNull()
})

it('resolves Meta Muse model variants across OpenRouter, direct Meta, and contributor tiers', () => {
  const catalog = indexModelsDevCatalog({
    openrouter: {
      models: {
        'meta/muse-wonder': { cost: { input: 4, output: 20, cache_read: 0.2 } },
        'meta/muse-ember': { cost: { input: 0.1, output: 0.5, cache_read: 0.004 } },
        'meta/muse-spark-1.3': { cost: { input: 1.25, output: 4.25, cache_read: 0.15 } }
      }
    },
    'opencode-go': {
      models: {
        'muse-spark-1.3-contributor': { cost: { input: 0.1, output: 0.2, cache_read: 0.002 } }
      }
    }
  })

  expect(lookupModelInCatalog(catalog, 'muse-wonder-1.0')?.modelKey).toBe('meta/muse-wonder')
  expect(lookupModelInCatalog(catalog, 'muse-wonder-full-1.0')?.modelKey).toBe('meta/muse-wonder')
  expect(lookupModelInCatalog(catalog, 'muse-ember-1.0')?.modelKey).toBe('meta/muse-ember')
  expect(lookupModelInCatalog(catalog, 'muse-spark-1.3-contributor')?.inputPerMillionUsd).toBe(0.1)
  expect(lookupModelInCatalog(catalog, 'muse-wonder-1.0-contributor')?.inputPerMillionUsd).toBe(4)
})
