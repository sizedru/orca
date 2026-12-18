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

export async function antigravityDevCommand(
  platform = process.platform
): Promise<string | undefined> {
  if (platform !== 'darwin') {
    return undefined
  }

  const devRoot = process.env.ORCA_DEV_REPO_ROOT
  if (devRoot && isAbsolute(devRoot)) {
    const devCommand = join(devRoot, 'out', 'bin', ANTIGRAVITY_WRAPPER_COMMAND)
    if (await isExecutable(devCommand)) {
      return devCommand
    }
  }

  const installedCommand = join(homedir(), '.local', 'bin', ANTIGRAVITY_WRAPPER_COMMAND)
  return (await isExecutable(installedCommand)) ? installedCommand : undefined
}
