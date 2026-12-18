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
