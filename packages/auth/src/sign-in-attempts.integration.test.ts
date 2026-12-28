import { createHash, randomUUID } from 'node:crypto'
import { hashPassword } from 'better-auth/crypto'
import { Pool } from 'pg'
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest'

// There is no Next request here to write cookies into.
vi.mock('better-auth/next-js', () => ({ nextCookies: () => ({ id: 'next-cookies' }) }))

const mail = vi.hoisted(() => ({ link: '' }))
vi.mock('@beaconhs/emails', () => ({
  sendVia: async (_config: unknown, message: { text: string }) => {
    mail.link = message.text.match(/https?:\S+/)![0]
  },
}))

import { clearAttempts } from '@beaconhs/jobs/rate-limit'
import { getAuth } from './server'

for (const value of [
  process.env.AUTH_DATABASE_URL,
  process.env.SUPERADMIN_DATABASE_URL,
  process.env.REDIS_URL,
]) {
  if (!value || !['localhost', '127.0.0.1'].includes(new URL(value).hostname))
    throw new Error('Sign-in attempt tests require isolated localhost services')
}

const admin = new Pool({ connectionString: process.env.SUPERADMIN_DATABASE_URL, max: 1 })
const origin = new URL(process.env.BETTER_AUTH_URL ?? 'http://localhost:3000').origin
const password = randomUUID()
const userId = randomUUID()
const email = `${userId}@example.test`
const accountKey = `sign-in:${createHash('sha256').update(email).digest('hex')}`

/** Each attempt comes from another address. */
let host = 0
const signIn = (address: string, secret: string, cookie = '') =>
  getAuth().handler(
    new Request(`${origin}/api/auth/sign-in/email`, {
      method: 'POST',
      headers: {
        origin,
        'content-type': 'application/json',
        'accept-language': 'fr',
        cookie,
        'x-forwarded-for': `203.0.113.${++host}`,
      },
      body: JSON.stringify({ email: address, password: secret }),
    }),
  )

/** The cookies a browser would send back after this response. */
const cookiesOf = (response: Response) =>
  response.headers
    .getSetCookie()
    .map((cookie) => cookie.split(';')[0])
    .filter((cookie) => !cookie!.includes('session_token'))
    .join('; ')
const guess = async (times: number, cookie?: string) => {
  const statuses = []
  for (let i = 0; i < times; i++)
    statuses.push((await signIn(email, 'wrong-password', cookie)).status)
  return statuses
}

beforeAll(async () => {
  await admin.query(
    'insert into "user" (id, email, name, "emailVerified") values ($1, $2, $3, true)',
    [userId, email, 'V'],
  )
  await admin.query(
    'insert into account (id, "userId", "accountId", "providerId", password) values ($1, $2, $2, $3, $4)',
    [randomUUID(), userId, 'credential', await hashPassword(password)],
  )
})
afterEach(() => vi.unstubAllEnvs())
afterAll(async () => {
  await admin.query('delete from "user" where id = $1', [userId])
  await admin.end()
})

it('makes an account wait after ten wrong passwords, whatever address they come from', async () => {
  // Right passwords do not use up the allowance.
  for (let i = 0; i < 11; i++) expect((await signIn(email, password)).status).toBe(200)

  for (let i = 0; i < 10; i++)
    expect((await signIn(i % 2 ? email : email.toUpperCase(), 'wrong-password')).status).toBe(401)
  const refused = await signIn(email, password)
  expect(refused.status).toBe(429)
  expect(await refused.json()).toMatchObject({
    message: expect.stringMatching(/^Trop de tentatives/),
  })

  // An unknown address behaves the same, so the wait does not tell who has an account.
  const unknown = `${randomUUID()}@example.test`
  for (let i = 0; i < 10; i++) expect((await signIn(unknown, 'wrong-password')).status).toBe(401)
  expect((await signIn(unknown, 'wrong-password')).status).toBe(429)
}, 60_000)

it('lets the owner in from a browser they used before, while strangers make the account wait', async () => {
  await clearAttempts(accountKey)
  const known = cookiesOf(await signIn(email, password))
  await guess(10)
  expect((await signIn(email, password)).status).toBe(429)
  expect((await signIn(email, password, known)).status).toBe(200)
  // The browser is known for this account only, and has a limit of its own.
  const other = `${randomUUID()}@example.test`
  for (let i = 0; i < 10; i++) await signIn(other, 'wrong-password')
  expect((await signIn(other, 'wrong-password', known)).status).toBe(429)
  expect((await guess(11, known)).at(-1)).toBe(429)
}, 60_000)

it('ends the wait after a password reset and after a sign-in by email link', async () => {
  await clearAttempts(accountKey)
  vi.stubEnv('NODE_ENV', 'development') // sends the mail directly
  /** The link of the mail this request sends, which may follow the answer. */
  const linkOf = async (path: string, body: object) => {
    mail.link = ''
    await post(path, body)
    await vi.waitFor(() => expect(mail.link).not.toBe(''))
    return mail.link
  }
  const post = (path: string, body: object, cookie = '') =>
    getAuth().handler(
      new Request(`${origin}/api/auth/${path}`, {
        method: 'POST',
        headers: { origin, 'content-type': 'application/json', cookie },
        body: JSON.stringify(body),
      }),
    )
  await guess(10)
  expect((await signIn(email, password)).status).toBe(429)
  const forgot = () => linkOf('request-password-reset', { email, redirectTo: '/reset-password' })
  const token = new URL(await forgot()).pathname.split('/').at(-1)
  expect((await post('reset-password', { newPassword: password, token })).status).toBe(200)
  expect((await signIn(email, password)).status).toBe(200)

  await guess(10)
  expect((await signIn(email, password)).status).toBe(429)
  const link = await linkOf('sign-in/magic-link', { email, callbackURL: '/' })
  const opened = await getAuth().handler(new Request(link))
  expect((await signIn(email, password)).status).toBe(200)
  // The browser that opened the link is known from now on.
  const known = cookiesOf(opened)
  await guess(10)
  expect((await signIn(email, password)).status).toBe(429)
  expect((await signIn(email, password, known)).status).toBe(200)

  // Someone who forgot the password can use the new one at once.
  expect((await guess(11, known)).at(-1)).toBe(429)
  const next = new URL(await forgot()).pathname.split('/').at(-1)
  await post('reset-password', { newPassword: password, token: next }, known)
  expect((await signIn(email, password, known)).status).toBe(200)
}, 60_000)
