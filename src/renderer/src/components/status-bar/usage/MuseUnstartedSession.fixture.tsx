import { defineFixture } from '../../../component-fixtures/component-fixture'
import { setRendererUiLanguage } from '@/i18n/i18n'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import type { ProviderRateLimits } from '../../../../../shared/agent-usage/rate-limits/rate-limit-types'
import type { StatusBarUsageMode } from '../../../../../shared/status-bar/status-bar-usage-mode'
import { ProviderSegment } from './StatusBarProviderSegment'
import { UsageRosterPanel } from './UsageRosterPanel'
import { ProviderPanel } from './provider-usage-panel'

const NOW = Date.now()
const HOUR = 3_600_000
const noop = (): void => {}

function muse(weekly: boolean): ProviderRateLimits {
  return {
    provider: 'muse',
    session: null,
    weekly: weekly
      ? {
          usedPercent: 14,
          windowMinutes: 10_080,
          resetsAt: NOW + 34 * HOUR,
          resetDescription: null
        }
      : null,
    updatedAt: NOW,
    error: null,
    status: 'ok',
    usageMetadata: { unstartedSession: { weeklyReadAt: weekly ? NOW - 2 * HOUR : null } }
  }
}

function Harness({ p, mode }: { p: ProviderRateLimits; mode: StatusBarUsageMode }) {
  return (
    <div className="flex h-[420px] flex-col gap-3 bg-background p-3 text-xs">
      <ProviderSegment p={p} display="remaining" mode={mode} />
      <DropdownMenu defaultOpen modal={false}>
        <DropdownMenuTrigger>Usage</DropdownMenuTrigger>
        <DropdownMenuContent align="start" variant="picker" className="w-[400px]">
          <UsageRosterPanel
            providers={[p]}
            display="remaining"
            statusBarUsageMode={mode}
            onStatusBarUsageModeChange={noop}
            isRefreshing={false}
            onRefresh={noop}
            onOpenProvider={noop}
            onSignIn={noop}
            canSignIn={() => false}
            onManageAccounts={noop}
            onUsageDetails={noop}
          />
          <div className="border-t border-border p-3">
            <ProviderPanel p={p} usagePercentageDisplay="remaining" />
          </div>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}

const fixture = (mode: StatusBarUsageMode, weekly = true) =>
  defineFixture({
    width: 440,
    store: { usagePercentageDisplay: 'remaining', statusBarUsageMode: mode },
    render: () => <Harness p={muse(weekly)} mode={mode} />,
    interact: () => setRendererUiLanguage('ru')
  })

export const detailed = fixture('verbose')
export const compact = fixture('compact')
export const noWeekly = fixture('verbose', false)
