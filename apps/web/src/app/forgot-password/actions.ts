'use server'

// Public "forgot password" entry point. Triggers Better-Auth's reset flow,
// which emails the user a link (via `sendResetPassword` in the auth config).
// Always reports success so the form never reveals which emails are registered.

import { createHash } from 'node:crypto'
import { headers } from 'next/headers'
import { getAuth } from '@beaconhs/auth'
import { consumeRateLimit } from '@beaconhs/jobs/rate-limit'
import { clientAddress } from '@/lib/client-address'

const WINDOW_SECONDS = 60 * 60
/** Generous, because a whole site can share one address. */
const REQUESTS_PER_ADDRESS = 30
const EMAILS_PER_ACCOUNT = 5

/**
 * This action calls Better Auth directly, so its own HTTP rate limit never runs.
 * The address goes first: a blocked client cannot use up an account's allowance.
 */
async function resetAllowed(requestHeaders: Headers, email: string): Promise<boolean> {
  for (const [kind, value, limit] of [
    ['address', clientAddress(requestHeaders), REQUESTS_PER_ADDRESS],
    ['email', email, EMAILS_PER_ACCOUNT],
  ] as const) {
    const key = `password-reset:${kind}:${createHash('sha256').update(value).digest('hex')}`
    const { allowed } = await consumeRateLimit({ key, limit, windowSeconds: WINDOW_SECONDS })
    if (!allowed) return false
  }
  return true
}

export async function requestReset(
  _prev: { sent: boolean } | null,
  formData: FormData,
): Promise<{ sent: boolean }> {
  const email = String(formData.get('email') ?? '')
    .trim()
    .toLowerCase()
  if (email && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
    try {
      const requestHeaders = (await headers()) as unknown as Headers
      // A limited request looks like any other: the answer must not say more.
      if (await resetAllowed(requestHeaders, email)) {
        await getAuth().api.requestPasswordReset({
          body: { email, redirectTo: '/reset-password' },
          headers: requestHeaders,
        })
      }
    } catch (error) {
      console.error('Password reset request failed', error)
      // Never surface mail/lookup failures to the client — they'd leak account existence.
    }
  }
  return { sent: true }
}
