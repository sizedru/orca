# Usage export to Postgres

Each finished agent turn (tokens by kind, cost, model, agent, workspace, host, time) is sent to a Postgres `agent_turns` table. Off until `ORCA_USAGE_EXPORT_URL` is set.

## Setup

1. An admin runs `src/main/usage-export/schema.sql` on the target database (table, indexes, and the commented role and grants). Orca never creates or alters the schema. The optional `price_details` column can be added independently. Existing price columns are required.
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

`price_amount` is an independent USD estimate. Claude and Codex freeze their catalog rates in the journal at capture time. Older rows and other agents use the catalog at export time. If any model lacks an OpenRouter rate, the OpenRouter estimate is NULL. `price_model` identifies a single matched model. Scalar rates (USD per million tokens) are NULL when multiple rate groups apply, or for a mix of short and hourly writes in `price_cache_write`.

`price_details` stores one JSON object per model and rate group in an array. `aboveTokens` is the exclusive request input threshold (0 for base prices). `cacheWrite5m` and `cacheWrite1h` are subsets of `tokens.cacheWrite`. The remainder has unknown lifetime and uses the catalog write rate. Claude hourly writes use twice the input rate. Claude web searches are priced separately per request in USD. Codex reasoning is already in output. To enable details on an existing table, run as the table owner:

```sql
ALTER TABLE agent_turns ADD COLUMN IF NOT EXISTS price_details jsonb;
```

```sql
SELECT date_trunc('day', completed_at) AS day, agent, model,
       sum(input_tokens) AS input, sum(output_tokens) AS output,
       sum(cache_read_tokens) AS cache_read, sum(cost_amount) AS cost
FROM agent_turns GROUP BY 1, 2, 3 ORDER BY 1 DESC;
```

## Known weak decision: secrets in environment variables

`ORCA_USAGE_EXPORT_URL` (with the Postgres password) and `ORCA_OPENROUTER_API_KEY` are read from the environment. This was chosen for speed and is a poor long-term choice; revisit it.

- On macOS the LaunchAgent `local.orca.env` runs `launchctl setenv`, which exposes the values to every GUI app and child process of the user, and any process can read them back with `launchctl getenv`. A file with mode 600 does not protect them.
- The OpenRouter key uses the Orca-specific name `ORCA_OPENROUTER_API_KEY` on purpose, so other tools that read the generic `OPENROUTER_API_KEY` do not pick it up.
- The Postgres password was pasted into a chat and stored in `~/.config/orca/set-launchd-env.sh`; rotate the `orca_usage` role password.

Better options, in order: keep the secret in the OS store (macOS Keychain via `security find-generic-password`, Windows Credential Manager) and read it only inside Orca; on Linux use a mode 600 `EnvironmentFile=` or `systemd-creds` for the service.
