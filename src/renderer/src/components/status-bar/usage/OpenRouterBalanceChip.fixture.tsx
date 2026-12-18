import { defineFixture } from '../../../component-fixtures/component-fixture'
import type {
  ProviderRateLimits,
  RateLimitWindow
} from '../../../../../shared/agent-usage/rate-limits/rate-limit-types'
import { ProviderSegment } from './StatusBarProviderSegment'
import { UsageUnitLabel } from './usage-unit-label'
import { OpenRouterBalanceChip } from './OpenRouterBalanceChip'

const NOW = Date.now()

function win(usedPercent: number, windowMinutes: number): RateLimitWindow {
  return { usedPercent, windowMinutes, resetsAt: NOW + 3_600_000, resetDescription: null }
}

function reading(
  id: ProviderRateLimits['provider'],
  windows: Partial<ProviderRateLimits>
): ProviderRateLimits {
  return {
    provider: id,
    session: null,
    weekly: null,
    updatedAt: NOW,
    error: null,
    status: 'ok',
    ...windows
  }
}

const providers = [
  reading('antigravity', { session: win(44, 300) }),
  reading('codex', { session: win(10, 300), weekly: win(95, 10_080) }),
  reading('claude', { session: win(16, 300), weekly: win(40, 10_080) }),
  reading('grok', { weekly: win(93, 10_080) })
]

export const bar = defineFixture({
  width: 420,
  render: () => (
    <div className="flex h-6 items-center gap-3.5 bg-background px-3.5 text-xs">
      <UsageUnitLabel display="remaining" />
      {providers.map((p) => (
        <ProviderSegment key={p.provider} p={p} compact display="remaining" mode="compact" />
      ))}
      <OpenRouterBalanceChip
        balance={{
          status: 'ok',
          remainingUsd: 12.34,
          totalCreditsUsd: 50,
          usedUsd: 37.66,
          fetchedAt: NOW
        }}
      />
    </div>
  )
})
