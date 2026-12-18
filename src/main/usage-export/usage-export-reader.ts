import SyncDatabase from '../sqlite/sync-database'
import { journalDomainDatabasePath } from '../native-chat/agent-session-journal/database/journal-host-database'
import type { UsageExportSourceRow } from './usage-export-row'

const TURN_BATCH_LIMIT = 200

export type UsageExportChat = {
  sessionId: string
  epoch: string
  lastSequence: number
  workspaceId: string
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function asNumber(value: unknown): number {
  return typeof value === 'number' ? value : 0
}

export class UsageExportReader {
  private db: SyncDatabase | null = null

  constructor(private readonly stateDirectory: string) {}

  private open(): SyncDatabase {
    this.db ??= new SyncDatabase(journalDomainDatabasePath(this.stateDirectory), {
      readonly: true,
      fileMustExist: true
    })
    return this.db
  }

  close(): void {
    try {
      this.db?.close()
    } catch {
      // Closing a read-only handle that already failed has nothing left to release.
    }
    this.db = null
  }

  listChats(): UsageExportChat[] {
    const rows = this.open()
      .prepare('SELECT session_id, epoch, last_sequence, workspace_id FROM journal_chat_state')
      .all()
    return rows.flatMap((row) =>
      typeof row.session_id === 'string' && typeof row.epoch === 'string'
        ? [
            {
              sessionId: row.session_id,
              epoch: row.epoch,
              lastSequence: asNumber(row.last_sequence),
              workspaceId: asString(row.workspace_id)
            }
          ]
        : []
    )
  }

  readTurnsAfter(chat: UsageExportChat, afterSequence: number): UsageExportSourceRow[] {
    const db = this.open()
    const agentRow = db
      .prepare(
        `SELECT json_extract(record_json,'$.provider') AS provider
         FROM agent_session_records WHERE session_id=?`
      )
      .get(chat.sessionId)
    const agent = asString(agentRow?.provider)
    const rows = db
      .prepare(
        `SELECT item_id, revision, sequence, lifecycle_state, payload_json
         FROM journal_items
         WHERE session_id=? AND epoch=? AND kind='turn' AND hidden=0 AND sequence>?
         ORDER BY sequence LIMIT ?`
      )
      .all(chat.sessionId, chat.epoch, afterSequence, TURN_BATCH_LIMIT)
    return rows.map((row) => ({
      sessionId: chat.sessionId,
      epoch: chat.epoch,
      itemId: asString(row.item_id),
      revision: asNumber(row.revision),
      sequence: asNumber(row.sequence),
      lifecycleState: typeof row.lifecycle_state === 'string' ? row.lifecycle_state : null,
      payloadJson: asString(row.payload_json),
      agent,
      workspaceId: chat.workspaceId
    }))
  }
}
