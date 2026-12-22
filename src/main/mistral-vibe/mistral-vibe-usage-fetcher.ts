import { getManagedDataAccountService } from '../managed-data-accounts/service'
import { mistralVibeUsageUnavailable } from './mistral-vibe-usage-response'
import type { ProviderRateLimits } from '../../shared/agent-usage/rate-limits/rate-limit-types'

export function mistralVibeUsageAccountId(): string | null {
  return getManagedDataAccountService().list('mistral-vibe').activeAccountId
}

export async function fetchMistralVibeUsage(_signal: AbortSignal): Promise<ProviderRateLimits> {
  return mistralVibeUsageUnavailable(
    'Mistral Vibe usage polling is temporarily disabled to protect sign-in.'
  )
}
