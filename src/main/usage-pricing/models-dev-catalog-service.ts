import { mkdir, readFile, stat } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { durableWriteTempPath, writeFileDurable } from '../filesystem/durable-file-write'
import { getProfileUserDataPath } from '../orca-profiles/profile-storage-paths'
import {
  computeCatalogTurnCostUsd,
  fallbackBuiltInModelRate,
  indexModelsDevCatalog,
  lookupModelInCatalog,
  type IndexedModelsDevCatalog,
  type ModelPricingRate
} from './models-dev-catalog'
import type { NormalizedTurnTokens } from './token-usage-normalizer'

const MODELS_DEV_URL = 'https://models.dev/api.json'
const CACHE_FILE_NAME = 'orca-models-dev-catalog.json'
const CACHE_TTL_MS = 24 * 60 * 60 * 1000
const FETCH_TIMEOUT_MS = 15_000
const MAX_CATALOG_BYTES = 20 * 1024 * 1024

let liveCatalog: IndexedModelsDevCatalog | null = null
let diskLoadStarted = false
let refreshInFlight: Promise<void> | null = null
let lastRefreshAttemptAt = 0
let refreshedAt = 0
const MIN_RETRY_INTERVAL_MS = 10 * 60 * 1000

function resolveCacheFilePath(): string | null {
  try {
    const dir = getProfileUserDataPath()
    return dir ? join(dir, CACHE_FILE_NAME) : null
  } catch {
    return null
  }
}

async function readBoundedResponseText(response: Response, maxBytes: number): Promise<string> {
  const reader = response.body?.getReader()
  if (!reader) {
    const text = await response.text()
    if (Buffer.byteLength(text, 'utf8') > maxBytes) {
      throw new Error('models.dev catalog exceeded byte cap')
    }
    return text
  }
  const chunks: Uint8Array[] = []
  let total = 0
  while (true) {
    const { done, value } = await reader.read()
    if (done) {
      break
    }
    total += value.byteLength
    if (total > maxBytes) {
      await reader.cancel().catch(() => {})
      throw new Error('models.dev catalog exceeded byte cap')
    }
    chunks.push(value)
  }
  return Buffer.concat(chunks).toString('utf8')
}

async function fetchAndCacheModelsDevCatalog(cachePath: string): Promise<void> {
  const now = Date.now()
  if (now - lastRefreshAttemptAt < MIN_RETRY_INTERVAL_MS) {
    return
  }
  lastRefreshAttemptAt = now
  const response = await fetch(MODELS_DEV_URL, {
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    headers: { accept: 'application/json' }
  })
  if (!response.ok) {
    return
  }
  const rawText = await readBoundedResponseText(response, MAX_CATALOG_BYTES)
  const parsed: unknown = JSON.parse(rawText)
  const indexed = indexModelsDevCatalog(parsed)
  if (!indexed) {
    return
  }
  liveCatalog = indexed
  refreshedAt = now
  await mkdir(dirname(cachePath), { recursive: true })
  await writeFileDurable(durableWriteTempPath(cachePath), cachePath, rawText, 0o600)
}

export function warmModelsDevCatalog(): void {
  if (!diskLoadStarted) {
    const cachePath = resolveCacheFilePath()
    if (!cachePath) {
      return
    }
    diskLoadStarted = true
    refreshInFlight = (async () => {
      let freshOnDisk = false
      try {
        const info = await stat(cachePath)
        if (info.isFile() && info.size > 0 && info.size <= MAX_CATALOG_BYTES) {
          const rawText = await readFile(cachePath, 'utf8')
          const indexed = indexModelsDevCatalog(JSON.parse(rawText))
          if (indexed) {
            liveCatalog ??= indexed
            refreshedAt = info.mtimeMs
            freshOnDisk = Date.now() - refreshedAt < CACHE_TTL_MS
          }
        }
      } catch {
        // Missing or corrupt cache triggers a background network refresh.
      }
      if (!freshOnDisk) {
        await fetchAndCacheModelsDevCatalog(cachePath).catch(() => {})
      }
    })().finally(() => {
      refreshInFlight = null
    })
    return
  }
  if (
    !refreshInFlight &&
    Date.now() - refreshedAt >= CACHE_TTL_MS &&
    Date.now() - lastRefreshAttemptAt >= MIN_RETRY_INTERVAL_MS
  ) {
    const cachePath = resolveCacheFilePath()
    if (!cachePath) {
      return
    }
    refreshInFlight = fetchAndCacheModelsDevCatalog(cachePath)
      .catch(() => {})
      .finally(() => {
        refreshInFlight = null
      })
  }
}

export function whenModelsDevCatalogWarmed(): Promise<void> {
  warmModelsDevCatalog()
  return refreshInFlight ?? Promise.resolve()
}

/** OpenRouter's rate only, with no vendor or reseller fallback. */
export function resolveOpenRouterPricingRate(rawModelId: string): ModelPricingRate | null {
  const providers = liveCatalog?.providers.filter((entry) => entry.provider === 'openrouter')
  return providers ? lookupModelInCatalog({ providers }, rawModelId) : null
}

export function resolveModelPricingRate(
  rawModelId: string | null | undefined
): ModelPricingRate | null {
  warmModelsDevCatalog()
  if (!rawModelId) {
    return null
  }
  return lookupModelInCatalog(liveCatalog, rawModelId) ?? fallbackBuiltInModelRate(rawModelId)
}

export function estimateTurnCostFromCatalog(
  rawModelId: string | null | undefined,
  tokens: NormalizedTurnTokens
): { costUsd: number; rate: ModelPricingRate } | null {
  const rate = resolveModelPricingRate(rawModelId)
  if (!rate) {
    return null
  }
  return { costUsd: computeCatalogTurnCostUsd(tokens, rate), rate }
}
