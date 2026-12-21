import postgres from 'postgres'
import type { UsageExportRow } from './usage-export-row'

const COLUMNS = [
  'turn_id',
  'revision',
  'host',
  'agent',
  'model',
  'session_id',
  'workspace_id',
  'workspace_path',
  'started_at',
  'completed_at',
  'duration_ms',
  'input_tokens',
  'output_tokens',
  'cache_read_tokens',
  'cache_write_tokens',
  'cost_amount',
  'currency',
  'cost_source',
  'price_amount',
  'price_input',
  'price_output',
  'price_cache_read',
  'price_cache_write',
  'price_model'
] as const

function toRecord(
  row: UsageExportRow
): Record<(typeof COLUMNS)[number], string | number | Date | null> {
  return {
    turn_id: row.turnId,
    revision: row.revision,
    host: row.host,
    agent: row.agent,
    model: row.model,
    session_id: row.sessionId,
    workspace_id: row.workspaceId,
    workspace_path: row.workspacePath,
    started_at: row.startedAt,
    completed_at: row.completedAt,
    duration_ms: row.durationMs === null ? null : Math.round(row.durationMs),
    input_tokens: row.inputTokens,
    output_tokens: row.outputTokens,
    cache_read_tokens: row.cacheReadTokens,
    cache_write_tokens: row.cacheWriteTokens,
    cost_amount: row.costAmount,
    currency: row.currency,
    cost_source: row.costSource,
    price_amount: row.priceAmount,
    price_input: row.priceInput,
    price_output: row.priceOutput,
    price_cache_read: row.priceCacheRead,
    price_cache_write: row.priceCacheWrite,
    price_model: row.priceModel
  }
}

export class UsageExportSink {
  private readonly sql: postgres.Sql

  constructor(readonly url: string) {
    this.sql = postgres(url, {
      max: 1,
      connect_timeout: 5,
      idle_timeout: 30,
      onnotice: () => undefined
    })
  }

  async insert(rows: readonly UsageExportRow[]): Promise<void> {
    if (rows.length === 0) {
      return
    }
    // The optional migration can land while this host is running.
    const [schema] = await this.sql<{ available: boolean }[]>`
      SELECT EXISTS (
        SELECT FROM pg_attribute WHERE attrelid = 'agent_turns'::regclass
          AND attname = 'price_details' AND NOT attisdropped
      ) AS available`
    const columns = schema.available ? ([...COLUMNS, 'price_details'] as const) : COLUMNS
    const records = rows.map((row) => ({
      ...toRecord(row),
      price_details: row.priceDetails ? this.sql.json(row.priceDetails) : null
    }))
    await this.sql`
      INSERT INTO agent_turns ${this.sql(records, ...columns)}
      ON CONFLICT (turn_id) DO UPDATE SET
        revision = EXCLUDED.revision,
        model = EXCLUDED.model,
        completed_at = EXCLUDED.completed_at,
        duration_ms = EXCLUDED.duration_ms,
        input_tokens = EXCLUDED.input_tokens,
        output_tokens = EXCLUDED.output_tokens,
        cache_read_tokens = EXCLUDED.cache_read_tokens,
        cache_write_tokens = EXCLUDED.cache_write_tokens,
        cost_amount = EXCLUDED.cost_amount,
        currency = EXCLUDED.currency,
        cost_source = EXCLUDED.cost_source,
        price_amount = EXCLUDED.price_amount,
        price_input = EXCLUDED.price_input,
        price_output = EXCLUDED.price_output,
        price_cache_read = EXCLUDED.price_cache_read,
        price_cache_write = EXCLUDED.price_cache_write,
        price_model = EXCLUDED.price_model,
        ${schema.available ? this.sql`price_details = EXCLUDED.price_details,` : this.sql``}
        exported_at = now()
      WHERE EXCLUDED.revision > agent_turns.revision`
  }

  async close(): Promise<void> {
    await this.sql.end({ timeout: 2 }).catch(() => undefined)
  }
}
