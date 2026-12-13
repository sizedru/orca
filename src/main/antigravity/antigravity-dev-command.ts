import { access, constants } from 'node:fs/promises'
import { homedir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { ANTIGRAVITY_WRAPPER_COMMAND } from '../../shared/agent-launch/catalog/acp-chat-command-display'

async function isExecutable(path: string): Promise<boolean> {
  try {
    await access(path, constants.X_OK)
    return true
  } catch {
    return false
  }
}

export type AntigravityDevCommandOptions = {
  env?: NodeJS.ProcessEnv
  home?: string
  versions?: { electron?: string }
  isExecutable?: (path: string) => boolean | Promise<boolean>
}

/** `agy-dev` shim that stands in for `agy`: on macOS for dev builds, on Linux only for server-only orcad
 *  (where it serves Gemini quota synced from a Mac and passes every other command to the real agy). */
export async function antigravityDevCommand(
  platform: NodeJS.Platform = process.platform,
  options: AntigravityDevCommandOptions = {}
): Promise<string | undefined> {
  const versions = options.versions ?? process.versions
  if (platform !== 'darwin' && !(platform === 'linux' && !versions.electron)) {
    return undefined
  }
  const env = options.env ?? process.env
  const canRun = options.isExecutable ?? isExecutable

  const devRoot = env.ORCA_DEV_REPO_ROOT
  if (devRoot && isAbsolute(devRoot)) {
    const devCommand = join(devRoot, 'out', 'bin', ANTIGRAVITY_WRAPPER_COMMAND)
    if (await canRun(devCommand)) {
      return devCommand
    }
  }

  const installedCommand = join(
    options.home ?? homedir(),
    '.local',
    'bin',
    ANTIGRAVITY_WRAPPER_COMMAND
  )
  return (await canRun(installedCommand)) ? installedCommand : undefined
}
