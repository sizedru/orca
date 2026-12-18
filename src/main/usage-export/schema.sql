CREATE TABLE IF NOT EXISTS agent_turns (
  turn_id text PRIMARY KEY,
  revision integer NOT NULL,
  host text NOT NULL,
  agent text NOT NULL,
  model text NOT NULL,
  session_id text NOT NULL,
  workspace_id text NOT NULL,
  workspace_path text NOT NULL,
  started_at timestamptz,
  completed_at timestamptz,
  duration_ms integer,
  input_tokens bigint NOT NULL DEFAULT 0,
  output_tokens bigint NOT NULL DEFAULT 0,
  cache_read_tokens bigint NOT NULL DEFAULT 0,
  cache_write_tokens bigint NOT NULL DEFAULT 0,
  cost_amount numeric(14,6),
  currency text NOT NULL DEFAULT 'USD',
  cost_source text NOT NULL DEFAULT '',
  exported_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS agent_turns_completed_at ON agent_turns (completed_at);
CREATE INDEX IF NOT EXISTS agent_turns_agent_model ON agent_turns (agent, model, completed_at);

-- Role Orca connects as: it can only insert and update its own rows.
-- CREATE ROLE orca_usage LOGIN PASSWORD '...';
-- GRANT INSERT, UPDATE ON agent_turns TO orca_usage;
-- GRANT SELECT ON agent_turns TO orca_usage;  -- ON CONFLICT ... WHERE reads the existing row
