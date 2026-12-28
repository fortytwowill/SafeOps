import { createHmac, hkdfSync, timingSafeEqual } from 'node:crypto'
import { configuredSecret } from '@beaconhs/crypto'

// A server action redirects back to its page with the outcome in the URL. The text is
// signed, so a link someone else wrote cannot put words in the app's mouth.

const SIGNATURE_LENGTH = 43

function signature(text: string): string {
  const secret = configuredSecret('BETTER_AUTH_SECRET')
  if (!secret && process.env.NODE_ENV !== 'test') {
    throw new Error('BETTER_AUTH_SECRET is required to sign page messages')
  }
  const key = hkdfSync('sha256', secret || 'test', '', 'beaconhs.page-message.v1', 32)
  return createHmac('sha256', Buffer.from(key)).update(text).digest('base64url')
}

/** The value of `?error=` or `?notice=`, for `URLSearchParams`. */
export function signPageMessage(text: string): string {
  return signature(text) + text
}

/** The same, encoded for a URL written by hand. */
export function pageMessageParam(text: string): string {
  return encodeURIComponent(signPageMessage(text))
}

/** The text of `?error=` or `?notice=`, or undefined when this app did not write it. */
export function readPageMessage(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const text = value.slice(SIGNATURE_LENGTH)
  const given = Buffer.from(value.slice(0, SIGNATURE_LENGTH))
  const expected = Buffer.from(signature(text))
  return given.length === expected.length && timingSafeEqual(given, expected) ? text : undefined
}
