import { randomUUID } from 'node:crypto'
import { Pool } from 'pg'
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'

const enqueueEmail = vi.hoisted(() => vi.fn())
// There is no Next request here to write cookies into.
vi.mock('better-auth/next-js', () => ({ nextCookies: () => ({ id: 'next-cookies' }) }))
vi.mock('@beaconhs/jobs', () => ({ enqueueEmail }))
import { getAuth, withAuthEmailContext } from './server'

for (const value of [
  process.env.AUTH_DATABASE_URL,
  process.env.SUPERADMIN_DATABASE_URL,
  process.env.REDIS_URL,
])
  if (!value || !['localhost', '127.0.0.1'].includes(new URL(value).hostname))
    throw new Error('Password reset limit tests require isolated localhost services')

const admin = new Pool({ connectionString: process.env.SUPERADMIN_DATABASE_URL, max: 1 })
const origin = new URL(process.env.BETTER_AUTH_URL ?? 'http://localhost:3000').origin
const users: string[] = []

async function account(): Promise<{ id: string; email: string }> {
  const id = randomUUID()
  const email = `${id}@example.test`
  await admin.query('insert into "user" (id, email, name) values ($1, $2, $3)', [id, email, 'V'])
  users.push(id)
  return { id, email }
}
/** Emails go out after the answer; leaves time for one too many to show up. */
async function mailed(count: number) {
  await vi.waitFor(() => expect(enqueueEmail.mock.calls.length).toBeGreaterThanOrEqual(count))
  await new Promise((resolve) => setTimeout(resolve, 200))
  expect(enqueueEmail).toHaveBeenCalledTimes(count)
}
/** The public endpoint, each time from another address. */
const ask = (email: string, host: number) =>
  getAuth().handler(
    new Request(`${origin}/api/auth/request-password-reset`, {
      method: 'POST',
      headers: {
        origin,
        'content-type': 'application/json',
        'x-forwarded-for': `203.0.113.${host}`,
      },
      body: JSON.stringify({ email, redirectTo: '/reset-password' }),
    }),
  )

beforeAll(() => {
  // Outside production, auth emails go to a local SMTP server instead.
  vi.stubEnv('NODE_ENV', 'production')
  vi.stubEnv('BETTER_AUTH_SECRET', 'test-secret-with-at-least-32-characters')
})
beforeEach(() => void enqueueEmail.mockReset())
afterAll(async () => {
  vi.unstubAllEnvs()
  await admin.query('delete from "user" where id = any($1)', [users])
  await admin.end()
})

it('mails one account five times an hour however many addresses ask, and answers the same', async () => {
  const { email } = await account()
  const answers = new Set<string>()
  for (let host = 1; host <= 8; host++) {
    const response = await ask(host % 2 ? email : email.toUpperCase(), host)
    answers.add(`${response.status} ${await response.text()}`)
  }
  expect(answers.size).toBe(1)
  await mailed(5)

  await ask((await account()).email, 1)
  await mailed(6)
})

it('still sends a reset that a signed-in member asks for', async () => {
  const { id, email } = await account()
  for (let host = 1; host <= 6; host++) await ask(email, host)
  await mailed(5)
  await withAuthEmailContext({ tenantId: randomUUID(), userId: id }, () =>
    getAuth().api.requestPasswordReset({ body: { email, redirectTo: '/reset-password' } }),
  )
  await mailed(6)
})

it('answers a registered address without waiting for its email', async () => {
  let queued = () => {}
  enqueueEmail.mockReturnValue(new Promise<void>((resolve) => (queued = resolve)))
  const { email } = await account()
  const answer = ask(email, 9).then((response) => response.status)
  const slow = new Promise((resolve) => setTimeout(() => resolve('waited for the email'), 2_000))
  expect(await Promise.race([answer, slow])).toBe(200)
  await vi.waitFor(() => expect(enqueueEmail).toHaveBeenCalledOnce())
  queued()
})

/** The public endpoint, each time from another address. */
const askForLink = (email: string, host: number) =>
  getAuth().handler(
    new Request(`${origin}/api/auth/sign-in/magic-link`, {
      method: 'POST',
      headers: {
        origin,
        'content-type': 'application/json',
        'x-forwarded-for': `203.0.113.${host}`,
      },
      body: JSON.stringify({ email, callbackURL: '/dashboard' }),
    }),
  )

it('mails a sign-in link only to an account, five times an hour, and answers the same', async () => {
  const { id, email } = await account()
  const answers = new Set<string>()
  for (let host = 101; host <= 108; host++) {
    const response = await askForLink(host % 2 ? email : email.toUpperCase(), host)
    answers.add(`${response.status} ${await response.text()}`)
  }
  expect(enqueueEmail).toHaveBeenCalledTimes(5)

  const unknown = await askForLink(`${randomUUID()}@example.test`, 109)
  answers.add(`${unknown.status} ${await unknown.text()}`)
  expect(answers.size).toBe(1)
  expect(enqueueEmail).toHaveBeenCalledTimes(5)

  await withAuthEmailContext({ tenantId: randomUUID(), userId: id }, () =>
    getAuth().api.signInMagicLink({ body: { email, callbackURL: '/' }, headers: new Headers() }),
  )
  expect(enqueueEmail).toHaveBeenCalledTimes(6)
})
