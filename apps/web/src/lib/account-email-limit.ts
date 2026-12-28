import 'server-only'

import { consumeRateLimit } from '@beaconhs/jobs/rate-limit'

export const ACCOUNT_EMAIL_LIMIT_ERROR =
  'Several emails were sent to this address in the last hour. Try again later.'

/**
 * Ask before a signed-in person has an invitation or password link mailed to an
 * account. One organisation can send an address five an hour. Strangers use a
 * separate allowance, so they cannot use this one up.
 */
export async function accountEmailAllowed(tenantId: string, email: string): Promise<boolean> {
  const { allowed } = await consumeRateLimit({
    key: `account-email:${tenantId}:${email.toLowerCase()}`,
    limit: 5,
    windowSeconds: 60 * 60,
  })
  return allowed
}
