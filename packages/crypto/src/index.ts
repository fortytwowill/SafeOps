// Server-only secret sealing (AES-256-GCM). Single shared implementation for
// every tenant credential BeaconHS stores at rest — sync-connection creds,
// email/SMS/AI provider keys, API keys, outbound-integration secrets.
//
// The key is derived via HKDF from DATA_ENCRYPTION_KEY, or BETTER_AUTH_SECRET
// while that is unset. Because the derivation is fixed, a secret sealed by a web
// admin action unseals in the worker (and vice-versa) as long as both share the
// same value. Setting DATA_ENCRYPTION_KEY to the current auth secret lets the
// auth secret rotate on its own without re-sealing anything. This module replaces the four
// byte-identical copies that previously lived in apps/web, sync, sms and emails.

import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes } from 'node:crypto'
import { configuredSecret } from './configured-secret'

export { configuredSecret }

const TEST_SECRET = 'beaconhs-dev-insecure-secret'
const HKDF_INFO = 'beaconhs.secret.v1'

function sourceSecret(): string {
  // `||`, not `??`: compose passes an unset variable as an empty string.
  const secret = configuredSecret('DATA_ENCRYPTION_KEY') || configuredSecret('BETTER_AUTH_SECRET')
  if (secret && (process.env.NODE_ENV !== 'production' || secret.length >= 32)) return secret
  // Never let a real deployment seal secrets under a publicly-known key: the
  // ciphertext would be trivially decryptable by anyone with the source. Only
  // tests may run without a secret; local development sets one in `.env`.
  if (process.env.NODE_ENV === 'production') {
    throw new Error(
      '[crypto] DATA_ENCRYPTION_KEY or BETTER_AUTH_SECRET must contain at least 32 characters in production to seal tenant secrets. ' +
        'Set it to the same value across every service sharing this database.',
    )
  }
  if (process.env.NODE_ENV !== 'test') {
    throw new Error(
      '[crypto] DATA_ENCRYPTION_KEY or BETTER_AUTH_SECRET is required to seal tenant secrets.',
    )
  }
  return TEST_SECRET
}

// Derived lazily so importing this module never throws at load time (the guard
// only fires when a secret is actually sealed/unsealed) and so a test can set
// the env before first use.
let cachedKey: Buffer | null = null
function key(): Buffer {
  if (!cachedKey) {
    cachedKey = Buffer.from(
      hkdfSync('sha256', Buffer.from(sourceSecret()), Buffer.alloc(0), Buffer.from(HKDF_INFO), 32),
    )
  }
  return cachedKey
}

export type SealedSecret = { ciphertext: string; nonce: string }

export function sealSecret(plain: string): SealedSecret {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key(), iv)
  const enc = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
  const tag = cipher.getAuthTag()
  return {
    ciphertext: Buffer.concat([enc, tag]).toString('base64'),
    nonce: iv.toString('base64'),
  }
}

export function unsealSecret(sealed: SealedSecret): string | null {
  try {
    const raw = Buffer.from(sealed.ciphertext, 'base64')
    if (raw.length < 16) return null
    const iv = Buffer.from(sealed.nonce, 'base64')
    const tag = raw.subarray(raw.length - 16)
    const enc = raw.subarray(0, raw.length - 16)
    const decipher = createDecipheriv('aes-256-gcm', key(), iv)
    decipher.setAuthTag(tag)
    return Buffer.concat([decipher.update(enc), decipher.final()]).toString('utf8')
  } catch {
    return null
  }
}

// Text-column form of a sealed value. The prefix tells it apart from a value
// stored before sealing, which readers take as it is.
const SEALED_PREFIX = 'sealed:v1:'

export function sealText(plain: string): string {
  const { ciphertext, nonce } = sealSecret(plain)
  return `${SEALED_PREFIX}${nonce}.${ciphertext}`
}

/** Throws when a sealed value cannot be opened: that is a wrong key, never "no value". */
export function openText(stored: string): string {
  if (!stored.startsWith(SEALED_PREFIX)) return stored
  const [nonce = '', ciphertext = ''] = stored.slice(SEALED_PREFIX.length).split('.')
  const plain = unsealSecret({ nonce, ciphertext })
  if (plain === null) {
    throw new Error('[crypto] A stored value cannot be opened; check DATA_ENCRYPTION_KEY.')
  }
  return plain
}

/** Lookup key of a random bearer token. Unkeyed: the token brings its own entropy. */
export function tokenHash(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}
