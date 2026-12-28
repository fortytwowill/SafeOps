import { randomUUID } from 'node:crypto'
import { Redis } from 'ioredis'
import { getRedisUrl } from './config'
import { redisReconnectOnError } from './connection'

let client: Redis | null = null
let clientConnect: Promise<void> | null = null

async function rateLimitClient() {
  if (!client) {
    client = new Redis(getRedisUrl(), {
      connectTimeout: 1_000,
      enableOfflineQueue: false,
      lazyConnect: true,
      maxRetriesPerRequest: 1,
      reconnectOnError: redisReconnectOnError,
    })
    // Command callers surface failures with request-specific context. Keep an
    // idle connection failure from becoming an unhandled EventEmitter error.
    client.on('error', () => undefined)
  }
  if (client.status === 'wait') {
    clientConnect ??= client.connect().finally(() => {
      clientConnect = null
    })
  }
  if (clientConnect) await clientConnect
  return client
}

function windowBucket(windowSeconds: number, nowMs = Date.now()) {
  return Math.floor(nowMs / (windowSeconds * 1_000))
}

function redisKey(key: string, windowSeconds: number, nowMs = Date.now()) {
  const encoded = Buffer.from(key).toString('base64url')
  return `rate-limit:${encoded}:${windowBucket(windowSeconds, nowMs)}`
}

const INCREMENT_WITH_EXPIRY = `
local count = redis.call('INCRBY', KEYS[1], ARGV[2])
if count == tonumber(ARGV[2]) then
  redis.call('EXPIRE', KEYS[1], ARGV[1])
end
return count
`

async function incrementCounter(key: string, windowSeconds: number, cost: number): Promise<number> {
  const redis = await rateLimitClient()
  const count = await redis.eval(INCREMENT_WITH_EXPIRY, 1, key, windowSeconds, cost)
  return Number(count)
}

type RateLimitStatus = {
  allowed: boolean
  count: number
  remaining: number
  resetAt: Date
}

export type RateLimitInput = {
  key: string
  limit: number
  windowSeconds: number
  /** Units this request uses; one unless it does several things at once. */
  cost?: number
}

function assertRateLimitWindow(input: Pick<RateLimitInput, 'key' | 'windowSeconds'>): void {
  if (
    typeof input.key !== 'string' ||
    input.key.length === 0 ||
    input.key.length > 512 ||
    /[\u0000-\u001f\u007f]/.test(input.key)
  ) {
    throw new Error('Rate-limit key is invalid or exceeds 512 characters.')
  }
  if (
    !Number.isSafeInteger(input.windowSeconds) ||
    input.windowSeconds < 1 ||
    input.windowSeconds > 365 * 24 * 3600
  ) {
    throw new Error('Rate-limit windowSeconds must be a positive bounded integer.')
  }
}

function assertRateLimitInput(input: RateLimitInput): void {
  assertRateLimitWindow(input)
  if (!Number.isSafeInteger(input.limit) || input.limit < 1 || input.limit > 10_000_000) {
    throw new Error('Rate-limit limit must be a positive bounded integer.')
  }
  if (input.cost !== undefined && (!Number.isSafeInteger(input.cost) || input.cost < 1)) {
    throw new Error('Rate-limit cost must be a positive integer.')
  }
}

/** Atomically consume one request from a fixed window. Unlike the failure
 * counter, the Nth request is allowed and N+1 is rejected. */
export async function consumeRateLimit(input: RateLimitInput): Promise<RateLimitStatus> {
  assertRateLimitInput(input)
  const nowMs = Date.now()
  const count = await incrementCounter(
    redisKey(input.key, input.windowSeconds, nowMs),
    input.windowSeconds,
    input.cost ?? 1,
  )
  const currentBucket = windowBucket(input.windowSeconds, nowMs)
  return {
    allowed: count <= input.limit,
    count,
    remaining: Math.max(0, input.limit - count),
    resetAt: new Date((currentBucket + 1) * input.windowSeconds * 1_000),
  }
}

/** Addresses one field value of a record may add to a flow email. */
export const MAX_TYPED_RECIPIENTS = 50
const TYPED_RECIPIENTS_PER_HOUR = 100
/** Records an API key adds have no submitter, and an import adds many. */
const API_TYPED_RECIPIENTS_PER_HOUR = 2_000

/**
 * Ask before a flow emails addresses the person filling in a record typed. The
 * mail leaves from the organisation's own address with that person's text, so
 * all their records share one budget of such addresses per hour. Records without
 * a submitter share one per workspace.
 */
export async function typedRecipientsAllowed(
  tenantId: string,
  submitter: string | null,
  count: number,
): Promise<boolean> {
  const rate = await consumeRateLimit({
    key: `flow-typed-recipients:${tenantId}:${submitter ?? 'api'}`,
    limit: submitter ? TYPED_RECIPIENTS_PER_HOUR : API_TYPED_RECIPIENTS_PER_HOUR,
    windowSeconds: 3600,
    cost: count,
  })
  return rate.allowed
}

const TAKE_SLOT = `
redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', ARGV[1])
if redis.call('ZCARD', KEYS[1]) >= tonumber(ARGV[2]) then return 0 end
redis.call('ZADD', KEYS[1], ARGV[3], ARGV[4])
redis.call('PEXPIREAT', KEYS[1], ARGV[3])
return 1
`

function slotsKey(key: string): string {
  return `slots:${Buffer.from(key).toString('base64url')}`
}

/**
 * Take one of a fixed number of slots for work that runs now. Null means all
 * are taken. Pass the result to `freeSlot`; a slot that is never freed, for
 * example after a crash, ends by itself after `seconds`.
 */
export async function takeSlot(
  key: string,
  limit: { slots: number; seconds: number },
): Promise<string | null> {
  const redis = await rateLimitClient()
  const now = Date.now()
  const slot = randomUUID()
  const taken = await redis.eval(
    TAKE_SLOT,
    1,
    slotsKey(key),
    now,
    limit.slots,
    now + limit.seconds * 1_000,
    slot,
  )
  return Number(taken) === 1 ? slot : null
}

export async function freeSlot(key: string, slot: string): Promise<void> {
  await (await rateLimitClient()).zrem(slotsKey(key), slot)
}

export async function resetRateLimit(input: Pick<RateLimitInput, 'key' | 'windowSeconds'>) {
  assertRateLimitWindow(input)
  await (await rateLimitClient()).del(redisKey(input.key, input.windowSeconds))
}

type BackoffPolicy = {
  /** Attempts allowed before the first wait. */
  freeAttempts: number
  /** The first wait; every further attempt doubles it. */
  baseSeconds: number
  maxSeconds: number
  /** Attempts are forgotten this long after the last one. */
  memorySeconds: number
  /** Forget them this long after the first one instead, however many follow. */
  fromFirst?: boolean
}

const BEGIN_ATTEMPT = `
local wait = redis.call('PTTL', KEYS[2])
if wait > 0 then return wait end
local count = redis.call('INCR', KEYS[1])
if count == 1 or ARGV[5] ~= '1' then redis.call('EXPIRE', KEYS[1], ARGV[4]) end
local over = count - tonumber(ARGV[1])
if over >= 0 then
  local seconds = math.min(tonumber(ARGV[3]), tonumber(ARGV[2]) * 2 ^ math.min(over, 30))
  redis.call('SET', KEYS[2], '1', 'EX', math.floor(seconds))
end
return 0
`

const WITHDRAW_ATTEMPT = `
if tonumber(redis.call('GET', KEYS[1]) or '0') > 0 then redis.call('DECR', KEYS[1]) end
redis.call('DEL', KEYS[2])
return 0
`

function attemptKeys(key: string): [count: string, wait: string] {
  const encoded = Buffer.from(key).toString('base64url')
  return [`attempts:${encoded}:count`, `attempts:${encoded}:wait`]
}

/**
 * Count an attempt before its outcome is known, so simultaneous guesses cannot
 * share one allowance. Call `withdrawAttempt` on success.
 */
export async function beginAttempt(
  key: string,
  policy: BackoffPolicy,
): Promise<{ allowed: boolean; retryAfterMs: number }> {
  const redis = await rateLimitClient()
  const wait = Number(
    await redis.eval(
      BEGIN_ATTEMPT,
      2,
      ...attemptKeys(key),
      policy.freeAttempts,
      policy.baseSeconds,
      policy.maxSeconds,
      policy.memorySeconds,
      policy.fromFirst ? '1' : '0',
    ),
  )
  return { allowed: wait === 0, retryAfterMs: wait }
}

/** Take back the latest attempt and the wait it may have started. */
export async function withdrawAttempt(key: string): Promise<void> {
  await (await rateLimitClient()).eval(WITHDRAW_ATTEMPT, 2, ...attemptKeys(key))
}

/** Forget all attempts and end the wait. */
export async function clearAttempts(key: string): Promise<void> {
  await (await rateLimitClient()).del(...attemptKeys(key))
}

export async function rememberKey(key: string, seconds: number): Promise<void> {
  await (await rateLimitClient()).set(`remembered:${key}`, '1', 'EX', seconds)
}

export async function isKeyRemembered(key: string): Promise<boolean> {
  return (await (await rateLimitClient()).exists(`remembered:${key}`)) === 1
}
