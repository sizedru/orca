import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { resolveCliCommandAsync } from '../../shared/shell/command-resolution/node-cli-command-async-resolution'
import { resolveAcpLaunchCommandAsync } from '../acp/launch/acp-launch-command'
import { fetchAntigravityRateLimits } from '../rate-limits/providers/antigravity/antigravity-usage-fetcher'
import { ANTIGRAVITY_LAUNCH_SPEC } from './antigravity-acp-launch-spec'

it.runIf(process.platform !== 'win32')(
  'refuses an Antigravity chat and quota probe when only the original agy is installed',
  async () => {
    const directory = await mkdtemp(join(tmpdir(), 'antigravity-wrapper-required-'))
    try {
      await writeFile(join(directory, 'agy'), '#!/bin/sh\nexit 0\n', { mode: 0o700 })
      const env = { PATH: directory, HOME: directory }
      // Exercise PATH resolution independently of a wrapper installed on the developer's machine.
      const spec = { ...ANTIGRAVITY_LAUNCH_SPEC, preferredCommand: undefined }
      await expect(
        resolveAcpLaunchCommandAsync(spec, env, {
          dataDirectory: null,
          resolveCommand: (command, options) =>
            resolveCliCommandAsync(command, { ...options, installDirAllowed: () => false })
        })
      ).rejects.toMatchObject({ reason: 'cliMissing', message: expect.stringContaining('agy-dev') })

      const usage = await fetchAntigravityRateLimits({
        platform: 'linux',
        resolveEnvironment: async () => env,
        runCommand: async () => {
          throw new Error('Antigravity must not spawn a process without its wrapper')
        }
      })
      expect(usage).toMatchObject({
        status: 'unavailable',
        error: expect.stringContaining('agy-dev'),
        usageMetadata: { failureKind: 'cli-unavailable' }
      })
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  }
)
