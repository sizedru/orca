# Usage export to Postgres

Each finished agent turn (tokens by kind, cost, model, agent, workspace, host, time) is sent to a Postgres `agent_turns` table. Off until `ORCA_USAGE_EXPORT_URL` is set.

## Setup

1. An admin runs `src/main/usage-export/schema.sql` on the target database (table, indexes, and the commented role and grants). Orca never creates or alters the schema.
2. Set on every machine that runs Orca, including servers:
   - `ORCA_USAGE_EXPORT_URL`: `postgres://orca_usage:...@host:5432/db`
   - `ORCA_USAGE_EXPORT_HOST`: the name stored in `host` (defaults to the OS hostname)
3. Restart Orca. On macOS a GUI launch does not see shell variables; use `launchctl setenv` or start Orca from a terminal.

## Behavior

- The first pass after enabling only records each chat's position (`usage-export-cursor.json` in the profile directory); older turns are never exported.
- A turn is sent 45 s after it ends, then re-sent only when a later revision is higher (`ON CONFLICT ... WHERE`), which is how late cost updates land.
- An unreachable Postgres changes nothing for chats: the cursor stays and the next pass (30 s, backing off to 10 min) retries.
- A rejected insert (missing table, wrong grants) keeps retrying and logs one warning per distinct message.
- Subagent turns are exported as ordinary rows.

## Columns

`turn_id` is `host:session:epoch:item` and is the upsert key. `cost_source` is `openrouter` for an estimate from the pricing catalog and `reported` when the agent sent its own amount; `cost_amount` is in `currency`.

```sql
SELECT date_trunc('day', completed_at) AS day, agent, model,
       sum(input_tokens) AS input, sum(output_tokens) AS output,
       sum(cache_read_tokens) AS cache_read, sum(cost_amount) AS cost
FROM agent_turns GROUP BY 1, 2, 3 ORDER BY 1 DESC;
```
