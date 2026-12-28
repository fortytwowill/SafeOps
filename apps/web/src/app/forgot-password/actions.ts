'use server'

// Public "forgot password" entry point. Triggers Better-Auth's reset flow,
// which emails the user a link (via `sendResetPassword` in the auth config).
// Always reports success so the form never reveals which emails are registered.

import { createHash } from 'node:crypto'
import { headers } from 'next/headers'
import { getAuth } from '@beaconhs/auth'
import { consumeRateLimit } from '@beaconhs/jobs/rate-limit'
import { clientAddress } from '@/lib/client-address'

/** Generous, because a whole site can share one address. */
const REQUESTS_PER_ADDRESS_PER_HOUR = 30

/**
 * This action calls Better Auth directly, so its own per-address limit never
 * runs. The limit per account is in the auth package, where every path meets.
 */
async function addressAllowed(requestHeaders: Headers): Promise<boolean> {
  const address = createHash('sha256').update(clientAddress(requestHeaders)).digest('hex')
  const { allowed } = await consumeRateLimit({
    key: `password-reset:address:${address}`,
    limit: REQUESTS_PER_ADDRESS_PER_HOUR,
    windowSeconds: 60 * 60,
  })
  return allowed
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
      if (await addressAllowed(requestHeaders)) {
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
