import React from 'react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { AgentIcon } from '@/components/agent/icons/AgentIcon'
import type { OpenRouterBalanceResult } from '../../../../../shared/agent-usage/rate-limits/openrouter-balance'

function formatUsd(value: number): string {
  return `$${value.toFixed(2)}`
}

/** maki's OpenRouter credit balance; hidden until a key is available. */
export function OpenRouterBalanceChip({
  balance
}: {
  balance: OpenRouterBalanceResult | null
}): React.JSX.Element | null {
  if (!balance || balance.status === 'no-key') {
    return null
  }
  const ok = balance.status === 'ok'
  const title = ok
    ? `OpenRouter: ${formatUsd(balance.remainingUsd)} left of ${formatUsd(balance.totalCreditsUsd)}`
    : balance.message
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          data-openrouter-balance=""
          className="inline-flex items-center gap-1 tabular-nums text-foreground"
        >
          <AgentIcon agent="maki" size={12} />
          {ok ? formatUsd(balance.remainingUsd) : '—'}
        </span>
      </TooltipTrigger>
      <TooltipContent side="top" sideOffset={6}>
        {title}
      </TooltipContent>
    </Tooltip>
  )
}
