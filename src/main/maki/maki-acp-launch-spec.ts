import { join } from 'node:path'
import { directoryAccountBinding } from '../acp/launch/acp-account-binding'
import type { AcpLaunchSpec } from '../acp/launch/acp-launch-contract'
import { connectMakiAcpAgent } from './maki-acp-usage'
import { resumeInvocationFromOptions } from '../native-chat/conversation-adoption/structured-agent-cli-conversations'
import type { AgentSessionModelOption } from '../../shared/agent-session/options/model-catalog/agent-session-model-option'

export function parseMakiModelListing(stdout: string): AgentSessionModelOption[] {
  const ids = new Set(
    stdout
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => /^[^/\s]+\/[^\s]+$/.test(line))
  )
  return [...ids].map((id) => ({ id, label: id, isDefault: false, efforts: [] }))
}

export const MAKI_LAUNCH_SPEC: AcpLaunchSpec = {
  agent: 'maki',
  command: 'maki',
  connect: connectMakiAcpAgent,
  args: ({ model }) => (model ? ['acp', '--model', model] : ['acp']),
  launchesWithModel: true,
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
    kind: 'command',
    args: ['models'],
    parse: parseMakiModelListing,
    listingNamesConfiguredModel: false
  },
  compaction: true,
  compactionInstructions: true,
  transcriptImport: null,
  sessionHistory: {
    rowAgents: ['maki'],
    rowSessionId: (link) => link.handle.nativeId,
    parseResumeArgs: (args) =>
      resumeInvocationFromOptions(args, {
        targetless: ['-c', '--continue'],
        markers: ['-r', '--resume', '-s', '--session']
      })
  }
}
