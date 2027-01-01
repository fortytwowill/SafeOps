import { createHash } from 'node:crypto'
import { headers } from 'next/headers'
import {
  beginAttempt,
  clearAttempts,
  consumeRateLimit,
  isKeyRemembered,
  rememberKey,
  withdrawAttempt,
} from '@beaconhs/jobs/rate-limit'
import { clientAddress } from './client-address'

const BACKOFF = { baseSeconds: 60, maxSeconds: 60 * 60, memorySeconds: 24 * 60 * 60 }
const CLIENT_ATTEMPTS = 8
const TENANT_ATTEMPTS = 30
/** Wrong PINs a known kiosk may see per hour. Counted from the first one, because a busy kiosk is
 * never idle long enough to forget its crew's typing mistakes. */
const KNOWN_CLIENT_POLICY = {
  ...BACKOFF,
  freeAttempts: TENANT_ATTEMPTS,
  memorySeconds: 60 * 60,
  fromFirst: true,
}
const KNOWN_CLIENT_SECONDS = 7 * 24 * 60 * 60

type PublicPinScope = 'people-kiosk' | 'equipment-kiosk'

type PublicPinRateLimitHandle = {
  client: string
  /** Null for a known client, whose attempts do not count towards the tenant. */
  tenant: string | null
}

/** Stable codes let the kiosk show translated copy; `error` stays English for logs and tests. */
export type PublicPinLimitFailure =
  | { ok: false; code: 'rate-limited'; retryAfterSeconds: number; error: string }
  | { ok: false; code: 'unavailable'; error: string }

function waitFailure(retryAfterMs: number): PublicPinLimitFailure {
  const seconds = Math.max(1, Math.ceil(retryAfterMs / 1_000))
  const minutes = Math.ceil(seconds / 60)
  const wait =
    seconds < 60 ? `${seconds} seconds` : `${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`
  return {
    ok: false,
    code: 'rate-limited',
    retryAfterSeconds: seconds,
    error: `Too many PIN attempts. Try again in ${wait}.`,
  }
}

function tenantAttemptsKey(scope: PublicPinScope, tenantId: string) {
  return `public-pin:${scope}:tenant:${tenantId.toLowerCase()}`
}

/**
 * Count a PIN attempt before the PIN is checked. Wrong PINs make first the
 * address and then the whole tenant wait, twice as long after every further
 * attempt. An address that used the right PIN in the last week is a known
 * kiosk: the tenant-wide wait does not stop it, so guessing from elsewhere
 * cannot close the kiosk for the crew.
 */
export async function guardPublicPinRateLimit(
  scope: PublicPinScope,
  tenantId: string,
): Promise<{ ok: true; handle: PublicPinRateLimitHandle } | PublicPinLimitFailure> {
  // A uuid matches in Postgres in either letter case; Redis keys do not.
  const tenantKey = tenantId.toLowerCase()
  try {
    const address = createHash('sha256')
      .update(clientAddress(await headers()))
      .digest('hex')
    const client = `public-pin:${scope}:client:${tenantKey}:${address}`
    const known = await isKeyRemembered(client)
    const own = await beginAttempt(
      client,
      known ? KNOWN_CLIENT_POLICY : { ...BACKOFF, freeAttempts: CLIENT_ATTEMPTS },
    )
    if (!own.allowed) return waitFailure(own.retryAfterMs)
    if (known) return { ok: true, handle: { client, tenant: null } }

    const tenant = tenantAttemptsKey(scope, tenantId)
    const shared = await beginAttempt(tenant, { ...BACKOFF, freeAttempts: TENANT_ATTEMPTS })
    if (shared.allowed) return { ok: true, handle: { client, tenant } }
    await withdrawAttempt(client)
    return waitFailure(shared.retryAfterMs)
  } catch (error) {
    console.error('Public PIN rate limit unavailable', error)
    return {
      ok: false,
      code: 'unavailable',
      error: 'Kiosk temporarily unavailable. Try again in a minute.',
    }
  }
}

/**
 * The PIN was right: stop counting this attempt and remember the address. Wrong
 * PINs stay counted, because other people may share the kiosk's address.
 */
export async function acceptPublicPin({ client, tenant }: PublicPinRateLimitHandle) {
  try {
    await Promise.all([
      withdrawAttempt(client),
      rememberKey(client, KNOWN_CLIENT_SECONDS),
      ...(tenant ? [withdrawAttempt(tenant)] : []),
    ])
  } catch (error) {
    console.error('Public PIN rate limit reset unavailable', error)
  }
}

/** An administrator saved the PIN: let a kiosk at a new address in, whoever was guessing before. */
export async function endPublicPinWait(scope: PublicPinScope, tenantId: string) {
  try {
    await clearAttempts(tenantAttemptsKey(scope, tenantId))
  } catch (error) {
    console.error('Public PIN rate limit reset unavailable', error)
  }
}

// The whole crew knows the PIN, so a right PIN must not mean unlimited records.
// The workspace limit leaves room for a large site at shift change.
const SCANS_PER_PERSON_PER_HOUR = 20
const SCANS_PER_TENANT_PER_HOUR = 5_000

/** Why this person cannot be signed in or out again now, or null when they can. */
export async function refusePeopleKioskScan(
  tenantId: string,
  personId: string,
): Promise<string | null> {
  const key = `people-kiosk-scan:${tenantId.toLowerCase()}`
  const windowSeconds = 60 * 60
  try {
    const person = await consumeRateLimit({
      key: `${key}:${personId.toLowerCase()}`,
      limit: SCANS_PER_PERSON_PER_HOUR,
      windowSeconds,
    })
    if (!person.allowed) return 'This person was signed in or out many times. Try again later.'
    const tenant = await consumeRateLimit({ key, limit: SCANS_PER_TENANT_PER_HOUR, windowSeconds })
    return tenant.allowed ? null : 'The kiosk recorded too many scans. Try again later.'
  } catch (error) {
    console.error('Kiosk scan limit unavailable', error)
    return 'Kiosk temporarily unavailable. Try again in a minute.'
  }
}
