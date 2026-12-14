import { join } from 'node:path'
import { directoryAccountBinding } from '../acp/launch/acp-account-binding'
import type { AcpLaunchSpec } from '../acp/launch/acp-launch-contract'

export const MAKI_LAUNCH_SPEC: AcpLaunchSpec = {
  agent: 'maki',
  command: 'maki',
  args: () => ['acp'],
  env: {},
  dialect: { interactionModes: { default: 'build', plan: 'plan' } },
  loginCommand: [],
  account: directoryAccountBinding('XDG_STATE_HOME', (homePath) =>
    join(homePath, '.local', 'state')
  ),
  installDirectories: ({ env, homePath }) => [
    join(homePath, '.local', 'bin'),
    join(env.CARGO_HOME || join(homePath, '.cargo'), 'bin'),
    ...(env.LOCALAPPDATA ? [join(env.LOCALAPPDATA, 'maki')] : [])
  ],
  modelDiscovery: {
    kind: 'unavailable',
    reason: 'Maki advertises models after a chat session starts.'
  },
  compaction: true,
  compactionInstructions: true,
  transcriptImport: null,
  sessionHistory: {
    rowAgents: [],
    rowSessionId: (link) => link.handle.nativeId,
    parseResumeArgs: () => null
  }
}
