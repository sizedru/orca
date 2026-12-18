import type { AgentSessionJournalReads } from '../../agent-session-journal/journal-reads'

export async function readSessionContextInputs(
  session: {
    journal: {
      reads: Pick<AgentSessionJournalReads, 'contextFloor' | 'threadGoalSource' | 'contextUsage'>
    }
  },
  capabilities: { contextUsage?: unknown } | null | undefined
) {
  const [floor, goalSource, contextUsage] = await Promise.all([
    session.journal.reads.contextFloor(),
    session.journal.reads.threadGoalSource(),
    capabilities?.contextUsage
      ? session.journal.reads.contextUsage({ includeCost: true })
      : undefined
  ])
  return [floor, goalSource, contextUsage] as const
}
