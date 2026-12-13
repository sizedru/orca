import { describe, expect, it } from 'vitest'
import { antigravityDevCommand } from './antigravity-dev-command'

const HOME = '/home/tester'
const SHIM = `${HOME}/.local/bin/agy-dev`
const node = {}
const electron = { electron: '40.0.0' }
const only =
  (...paths: string[]) =>
  (path: string) =>
    paths.includes(path)

describe('antigravityDevCommand', () => {
  it('uses the installed shim on macOS', async () => {
    await expect(
      antigravityDevCommand('darwin', {
        env: {},
        home: HOME,
        versions: electron,
        isExecutable: only(SHIM)
      })
    ).resolves.toBe(SHIM)
  })

  it('uses the installed shim on Linux server-only (plain Node)', async () => {
    await expect(
      antigravityDevCommand('linux', {
        env: {},
        home: HOME,
        versions: node,
        isExecutable: only(SHIM)
      })
    ).resolves.toBe(SHIM)
  })

  it('ignores the shim in the Linux desktop (Electron) app', async () => {
    await expect(
      antigravityDevCommand('linux', {
        env: {},
        home: HOME,
        versions: electron,
        isExecutable: only(SHIM)
      })
    ).resolves.toBeUndefined()
  })

  it('ignores the shim on Windows', async () => {
    await expect(
      antigravityDevCommand('win32', {
        env: {},
        home: HOME,
        versions: node,
        isExecutable: only(SHIM)
      })
    ).resolves.toBeUndefined()
  })

  it('prefers the dev repo shim and returns no preferred path when both shims are missing', async () => {
    const repoShim = '/repo/out/bin/agy-dev'
    const env = { ORCA_DEV_REPO_ROOT: '/repo' }
    await expect(
      antigravityDevCommand('linux', {
        env,
        home: HOME,
        versions: node,
        isExecutable: only(repoShim, SHIM)
      })
    ).resolves.toBe(repoShim)
    await expect(
      antigravityDevCommand('linux', { env, home: HOME, versions: node, isExecutable: only() })
    ).resolves.toBeUndefined()
  })
})
