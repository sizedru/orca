import { homedir } from 'node:os'
import { join } from 'node:path'

// Maki keeps one <id>.jsonl per session under <XDG_STATE_HOME>/maki/sessions.
export function resolveMakiSessionsDir(override?: string): string {
  if (override?.trim()) {
    return override.trim()
  }
  const stateHome = process.env.XDG_STATE_HOME?.trim() || join(homedir(), '.local', 'state')
  return join(stateHome, 'maki', 'sessions')
}
