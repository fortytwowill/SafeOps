import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'

let dir: string
afterEach(async () => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  await rm(dir, { recursive: true, force: true })
})

const isRunning = (pid: number) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

it('stops the converter behind the launcher on a timeout and does not try again', async () => {
  dir = await mkdtemp(join(tmpdir(), 'bhs-slow-soffice-'))
  const launcher = join(dir, 'soffice')
  // Like the packaged launcher: the real converter is a child process.
  await writeFile(launcher, `#!/bin/sh\nsleep 30 &\necho $! >> "${dir}/pids"\nwait\n`)
  await chmod(launcher, 0o755)
  vi.stubEnv('SOFFICE_PATH', launcher)
  vi.resetModules()
  const { sofficeConvert } = await import('./index')
  // The 180 s limit, shortened for a converter that never finishes.
  const setTimer = globalThis.setTimeout
  vi.spyOn(globalThis, 'setTimeout').mockImplementation(((fn: () => void, ms?: number) =>
    setTimer(fn, ms === 180_000 ? 500 : ms)) as typeof setTimeout)

  await expect(sofficeConvert(Buffer.from('x'), 'slides.odp', 'pdf')).rejects.toThrow(/timed out/)

  const pids = (await readFile(join(dir, 'pids'), 'utf8')).trim().split('\n').map(Number)
  expect(pids).toHaveLength(1)
  await vi.waitFor(() => expect(isRunning(pids[0]!)).toBe(false))
}, 20_000)
