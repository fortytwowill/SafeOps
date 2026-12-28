import { randomUUID } from 'node:crypto'
import { Pool } from 'pg'
import { afterAll, beforeEach, expect, it, vi } from 'vitest'

const enqueueEmail = vi.hoisted(() => vi.fn())
// There is no Next request here to write cookies into.
vi.mock('better-auth/next-js', () => ({ nextCookies: () => ({ id: 'next-cookies' }) }))
vi.mock('@beaconhs/jobs', () => ({ enqueueEmail }))

import { createInviteGrant, inviteCallbackPath } from './invites'
import { getAuth, revokeInviteLinks, withAuthEmailContext } from './server'

for (const value of [process.env.AUTH_DATABASE_URL, process.env.SUPERADMIN_DATABASE_URL]) {
  if (!value || !['localhost', '127.0.0.1'].includes(new URL(value).hostname))
    throw new Error('Invite link tests require isolated localhost services')
}

// Outside production, auth emails go to a local SMTP server instead.
vi.stubEnv('NODE_ENV', 'production')
vi.stubEnv('BETTER_AUTH_SECRET', 'test-secret-with-at-least-32-characters')

const admin = new Pool({ connectionString: process.env.SUPERADMIN_DATABASE_URL, max: 1 })
const origin = new URL(process.env.BETTER_AUTH_URL ?? 'http://localhost:3000').origin
const users: string[] = []
let userId: string
let email: string

beforeEach(async () => {
  enqueueEmail.mockReset()
  userId = randomUUID()
  email = `${userId}@example.test`
  users.push(userId)
  await admin.query('insert into "user" (id, email, name) values ($1, $2, $3)', [
    userId,
    email,
    'V',
  ])
})
afterAll(async () => {
  vi.unstubAllEnvs()
  await admin.query('delete from "user" where id = any($1)', [users])
  await admin.end()
})

const lastLink = () => /https?:\/\/\S+/.exec(enqueueEmail.mock.lastCall![0].text)![0]

async function invite(membershipId: string): Promise<string> {
  const tenantId = randomUUID()
  const grant = createInviteGrant({ membershipId, tenantId, userId, invitedAt: new Date() })
  await withAuthEmailContext({ tenantId, userId }, () =>
    getAuth().api.signInMagicLink({
      body: { email, name: 'V', callbackURL: inviteCallbackPath(grant) },
      headers: new Headers(),
    }),
  )
  return lastLink()
}

/** Whether the link signs in. The holder can edit the callback, so leave it out. */
async function signsIn(link: string): Promise<boolean> {
  const token = new URL(link).searchParams.get('token')
  const response = await getAuth().handler(
    new Request(`${origin}/api/auth/magic-link/verify?token=${token}`),
  )
  return response.headers.getSetCookie().some((cookie) => cookie.includes('session_token='))
}

it('ends the earlier link of an invitation that is sent again, and only that one', async () => {
  const membershipId = randomUUID()
  const elsewhere = await invite(randomUUID())
  const first = await invite(membershipId)
  const second = await invite(membershipId)
  expect(await signsIn(first)).toBe(false)
  expect(await signsIn(second)).toBe(true)
  expect(await signsIn(elsewhere)).toBe(true)
})

it('ends the link of an invitation that is removed', async () => {
  const membershipId = randomUUID()
  const link = await invite(membershipId)
  await revokeInviteLinks(membershipId)
  expect(await signsIn(link)).toBe(false)
})

it('ends every sign-in link when the password is reset', async () => {
  const link = await invite(randomUUID())
  const context = await getAuth().$context
  const token = randomUUID()
  await context.internalAdapter.createVerificationValue({
    identifier: `reset-password:${token}`,
    value: userId,
    expiresAt: new Date(Date.now() + 60_000),
  })
  const response = await getAuth().handler(
    new Request(`${origin}/api/auth/reset-password`, {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json' },
      body: JSON.stringify({ token, newPassword: randomUUID() }),
    }),
  )
  expect(response.status).toBe(200)
  expect(await signsIn(link)).toBe(false)
})
