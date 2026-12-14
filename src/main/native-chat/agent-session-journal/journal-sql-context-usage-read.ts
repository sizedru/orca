import { readJournalStoredItem } from './journal-stored-output-rows'
import type Database from '../../sqlite/sync-database'
import type { AgentJournalRenderItem } from '../../../shared/agent-session/journal/agent-session-journal-types'
import type { AgentSessionContextUsage } from '../../../shared/agent-session/conversation-context/agent-session-context-usage'
import { latestStructuredAgentContextFacts } from '../../../shared/agent-session/conversation-context/structured-agent-session-context-usage'
import { readAgentJournalTurn } from '../../../shared/agent-session/lifecycle/records/agent-session-turn-record'
import { isAgentSessionContextClear } from '../../../shared/agent-session/conversation-context/agent-session-context-clear'

export type JournalPrefix = readonly [string, string]

/** Turns and clears, newest first; ties keep the later-admitted row, as an insertion-order fold does. */
export const TURN_MARKERS = `SELECT payload_json FROM journal_items INDEXED BY journal_items_turn_marker
  WHERE session_id=? AND epoch=? AND hidden=0 AND turn_marker=1`
export const NEWEST_TURN_FIRST = 'ORDER BY sequence DESC, ordinal DESC'

/** Walks back to the newest clear, stopping early once older rows can no longer change any fact.
 * Cost is only tracked for agents that report it, so other sessions keep the used/window early-break. */
export function readContextUsage(
  db: Database.Database,
  prefix: JournalPrefix,
  includeCost = false
): AgentSessionContextUsage {
  const turns: AgentJournalRenderItem[] = []
  let used: number | null = null
  let usedPercentageOnly = false
  let cost: number | null = null
  let window: number | null = null
  for (const row of db.prepare(`${TURN_MARKERS} ${NEWEST_TURN_FIRST}`).iterate(...prefix)) {
    const item = readJournalStoredItem(db, prefix, row.payload_json)
    if (
      used !== null &&
      (!includeCost || (cost !== null && item.sequence < cost)) &&
      ((usedPercentageOnly && item.sequence < used) ||
        (window !== null && item.sequence < Math.min(used, window)))
    ) {
      break
    }
    turns.push(item)
    if (isAgentSessionContextClear(item.body)) {
      break
    }
    const facts = readAgentJournalTurn(item.body)?.contextUsage
    cost ??= facts?.cost ? item.sequence : null
    if (facts?.used) {
      if (used === null) {
        used = item.sequence
        usedPercentageOnly = facts.used.kind === 'percentage'
      } else if (item.sequence === used) {
        usedPercentageOnly &&= facts.used.kind === 'percentage'
      }
    }
    window ??= facts?.window ? item.sequence : null
  }
  return latestStructuredAgentContextFacts(turns.toReversed())
}
