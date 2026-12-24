// Operator switch for Chromium's own process sandbox (PDF_CHROMIUM_SANDBOX).
//
// Off by default: in a container the sandbox needs unprivileged user
// namespaces, which default seccomp profiles block, so turning it on without
// the matching container setting would stop every PDF. When it is on and cannot
// start, rendering fails with instructions; it never falls back to no sandbox.

export function chromiumSandboxEnabled(env: NodeJS.ProcessEnv): boolean {
  const value = (env.PDF_CHROMIUM_SANDBOX ?? '').trim().toLowerCase()
  if (value === '1' || value === 'true') return true
  if (value === '' || value === '0' || value === 'false') return false
  throw new Error('PDF_CHROMIUM_SANDBOX must be 1 or 0 (empty means 0)')
}

export function chromiumLaunchArgs(sandbox: boolean): string[] {
  return [
    ...(sandbox ? [] : ['--no-sandbox', '--disable-setuid-sandbox']),
    '--disable-dev-shm-usage',
    '--font-render-hinting=none',
  ]
}

const SANDBOX_FAILURE = /sandbox|zygote|credentials\.cc|namespace|chroot/i

/** Replaces Chromium's sandbox start-up failure with one that says what to fix.
 *  Any other launch failure is returned unchanged. */
export function explainChromiumLaunchFailure(error: unknown, sandbox: boolean): unknown {
  if (!sandbox || !(error instanceof Error)) return error
  const detail = error.message.split('\n').find((line) => SANDBOX_FAILURE.test(line))
  if (!detail) return error
  return new Error(
    'PDF_CHROMIUM_SANDBOX is on, but Chromium could not start its sandbox, so the PDF was not ' +
      'rendered. Run the web and worker containers as a non-root user with the seccomp profile ' +
      'docker/seccomp-chromium.json, and check that the host allows unprivileged user namespaces ' +
      'in containers. See "Chromium sandbox for PDFs" in docs/PRODUCTION_RUNBOOK.md. To render ' +
      `without the sandbox, unset PDF_CHROMIUM_SANDBOX. Chromium reported: ${detail.trim().slice(0, 300)}`,
    { cause: error },
  )
}
