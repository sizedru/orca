import type { AgentSessionJournalReads } from '../../agent-session-journal/journal-reads'

/** Context-side inputs in one read; cost is only tracked for agents whose dialect reports it. */
export async function readSessionContextInputs(
  session: {
    journal: {
      reads: Pick<AgentSessionJournalReads, 'contextFloor' | 'threadGoalSource' | 'contextUsage'>
    }
  },
  agent: string,
  capabilities: { contextUsage?: unknown } | null | undefined
) {
  const [floor, goalSource, contextUsage] = await Promise.all([
    session.journal.reads.contextFloor(),
    session.journal.reads.threadGoalSource(),
    capabilities?.contextUsage
      ? session.journal.reads.contextUsage({ includeCost: agent === 'maki' })
      : undefined
  ])
  return [floor, goalSource, contextUsage] as const
}
