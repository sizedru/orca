import { accessSync, constants } from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute, join } from 'node:path'

function isExecutable(path: string): boolean {
  try {
    accessSync(path, constants.X_OK)
    return true
  } catch {
    return false
  }
}

export function antigravityDevCommand(platform = process.platform): string | undefined {
  if (platform !== 'darwin') {
    return undefined
  }

  const devRoot = process.env.ORCA_DEV_REPO_ROOT
  if (devRoot && isAbsolute(devRoot)) {
    const devCommand = join(devRoot, 'out', 'bin', 'agy-dev')
    if (isExecutable(devCommand)) {
      return devCommand
    }
  }

  const installedCommand = join(homedir(), '.local', 'bin', 'agy-dev')
  return isExecutable(installedCommand) ? installedCommand : undefined
}
