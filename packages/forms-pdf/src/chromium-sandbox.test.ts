import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  chromiumLaunchArgs,
  chromiumSandboxEnabled,
  explainChromiumLaunchFailure,
} from './chromium-sandbox'
import { getBrowser } from './util'

const NO_SANDBOX_FLAGS = ['--no-sandbox', '--disable-setuid-sandbox']

describe('PDF_CHROMIUM_SANDBOX', () => {
  it('is off when unset, empty, 0 or false', () => {
    for (const value of [undefined, '', ' ', '0', 'false', 'FALSE']) {
      expect(chromiumSandboxEnabled({ PDF_CHROMIUM_SANDBOX: value } as NodeJS.ProcessEnv)).toBe(
        false,
      )
    }
  })

  it('is on for 1 or true', () => {
    for (const value of ['1', 'true', ' TRUE ']) {
      expect(chromiumSandboxEnabled({ PDF_CHROMIUM_SANDBOX: value } as NodeJS.ProcessEnv)).toBe(
        true,
      )
    }
  })

  it('rejects other values instead of quietly leaving the sandbox off', () => {
    expect(() =>
      chromiumSandboxEnabled({ PDF_CHROMIUM_SANDBOX: 'yes' } as unknown as NodeJS.ProcessEnv),
    ).toThrow('PDF_CHROMIUM_SANDBOX must be 1 or 0')
  })
})

describe('Chromium launch arguments', () => {
  it('keeps the existing arguments when the sandbox is off', () => {
    expect(chromiumLaunchArgs(false)).toEqual([
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-dev-shm-usage',
      '--font-render-hinting=none',
    ])
  })

  it('passes nothing that weakens the sandbox when it is on', () => {
    expect(chromiumLaunchArgs(true)).toEqual([
      '--disable-dev-shm-usage',
      '--font-render-hinting=none',
    ])
  })
})

describe('Chromium launch failures', () => {
  const noSandbox = new Error(
    'Failed to launch the browser process: Code: null\n\nstderr:\n' +
      '[1:1:FATAL:zygote_host_impl_linux.cc:132] No usable sandbox! If you are running on Ubuntu',
  )

  it('says what to fix when the sandbox cannot start', () => {
    const explained = explainChromiumLaunchFailure(noSandbox, true) as Error
    expect(explained.message).toContain('PDF_CHROMIUM_SANDBOX is on')
    expect(explained.message).toContain('docker/seccomp-chromium.json')
    expect(explained.message).toContain('non-root')
    expect(explained.message).toContain('docs/PRODUCTION_RUNBOOK.md')
    expect(explained.message).toContain('No usable sandbox!')
    expect(explained.cause).toBe(noSandbox)
  })

  it('recognises the refusal to run sandboxed as root', () => {
    const root = new Error('Running as root without --no-sandbox is not supported.')
    expect((explainChromiumLaunchFailure(root, true) as Error).cause).toBe(root)
  })

  it('quotes the chroot failure of a container that dropped SYS_CHROOT', () => {
    const chroot = new Error(
      'Failed to launch the browser process:  Code: null\n\nstderr:\n' +
        'Check failed: sys_chroot("/proc/self/fdinfo/") == 0\n' +
        '[1:1:FATAL:zygote_host_impl_linux.cc:225] Check failed: . : No such file or directory (2)',
    )
    expect((explainChromiumLaunchFailure(chroot, true) as Error).message).toContain('sys_chroot')
  })

  it('leaves unrelated failures and sandbox-off failures alone', () => {
    const missingLibrary = new Error('error while loading shared libraries: libnss3.so')
    expect(explainChromiumLaunchFailure(missingLibrary, true)).toBe(missingLibrary)
    expect(explainChromiumLaunchFailure(noSandbox, false)).toBe(noSandbox)
  })
})

// A stand-in browser that records its arguments and fails the way Chromium does
// when it is not allowed to create user namespaces.
describe.skipIf(process.platform === 'win32')('getBrowser', () => {
  let directory: string | undefined
  afterEach(() => {
    vi.unstubAllEnvs()
    if (directory) rmSync(directory, { recursive: true, force: true })
  })

  async function launchWith(value: string) {
    directory = mkdtempSync(join(tmpdir(), 'pdf-sandbox-'))
    const executable = join(directory, 'chrome')
    const log = join(directory, 'args')
    writeFileSync(
      executable,
      `#!/bin/sh\nprintf '%s\\n' "$@" >> '${log}'\necho 'FATAL: No usable sandbox!' >&2\nexit 1\n`,
    )
    chmodSync(executable, 0o755)
    vi.stubEnv('PUPPETEER_EXECUTABLE_PATH', executable)
    vi.stubEnv('PDF_CHROMIUM_SANDBOX', value)
    const error = await getBrowser().then(
      () => undefined,
      (reason: Error) => reason,
    )
    return { error, args: readFileSync(log, 'utf8').trim().split('\n') }
  }

  it('fails with instructions and never retries without the sandbox', async () => {
    const { error, args } = await launchWith('1')
    expect(error?.message).toContain('docker/seccomp-chromium.json')
    for (const flag of NO_SANDBOX_FLAGS) expect(args).not.toContain(flag)
    // One launch only: a retry would log the argument twice. (Puppeteer passes
    // --disable-dev-shm-usage itself as well, so count a flag only we add.)
    expect(args.filter((arg) => arg === '--font-render-hinting=none')).toHaveLength(1)
  })

  it('launches without the sandbox by default', async () => {
    const { error, args } = await launchWith('')
    expect(error?.message).not.toContain('PDF_CHROMIUM_SANDBOX')
    expect(args).toEqual(expect.arrayContaining(NO_SANDBOX_FLAGS))
  })
})

describe('docker/seccomp-chromium.json', () => {
  type Rule = { names: string[]; comment?: string }
  const profile = JSON.parse(
    readFileSync(new URL('../../../docker/seccomp-chromium.json', import.meta.url), 'utf8'),
  ) as { syscalls: Rule[] }
  const added = (rule: Rule) => rule.comment?.startsWith('SafeOps:') === true

  it('adds only the user-namespace calls Chromium makes', () => {
    const namespaceFlags = 0x7e020000
    const cloneWith = (flags: number) => ({
      names: ['clone'],
      action: 'SCMP_ACT_ALLOW',
      args: [{ index: 0, value: namespaceFlags, valueTwo: flags, op: 'SCMP_CMP_MASKED_EQ' }],
      comment: expect.any(String),
    })
    const [user, pid, net] = [0x10000000, 0x20000000, 0x40000000]
    expect(profile.syscalls.filter(added)).toEqual([
      cloneWith(user),
      cloneWith(user + pid + net),
      cloneWith(pid),
      {
        names: ['unshare'],
        action: 'SCMP_ACT_ALLOW',
        args: [{ index: 0, value: user, op: 'SCMP_CMP_EQ' }],
        comment: expect.any(String),
      },
    ])
  })

  it('is otherwise the moby seccomp/v0.3.0 default profile', () => {
    const base = { ...profile, syscalls: profile.syscalls.filter((rule) => !added(rule)) }
    // sha256 of upstream default.json after JSON.parse and JSON.stringify.
    expect(createHash('sha256').update(JSON.stringify(base)).digest('hex')).toBe(
      '3e30a4b18c1cab37399d130ba2abfbaa15827f1db45c451253314c635f57907d',
    )
  })
})
