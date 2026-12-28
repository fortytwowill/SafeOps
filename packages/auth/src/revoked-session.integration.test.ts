import { randomUUID } from 'node:crypto'
import { hashPassword } from 'better-auth/crypto'
import { Pool } from 'pg'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

// There is no Next request here to write cookies into.
vi.mock('better-auth/next-js', () => ({ nextCookies: () => ({ id: 'next-cookies' }) }))

import { getAuth } from './server'

for (const value of [process.env.AUTH_DATABASE_URL, process.env.SUPERADMIN_DATABASE_URL])
  if (!value || !['localhost', '127.0.0.1', '::1', '[::1]'].includes(new URL(value).hostname))
    throw new Error('Revoked session tests require an isolated localhost database')

const admin = new Pool({ connectionString: process.env.SUPERADMIN_DATABASE_URL, max: 1 })
const origin = new URL(process.env.BETTER_AUTH_URL ?? 'http://localhost:3000').origin
const userId = `revoked-${randomUUID()}`
const email = `${userId}@example.test`
const password = randomUUID()

beforeAll(async () => {
  await admin.query('insert into "user" (id, email, name) values ($1, $2, $3)', [
    userId,
    email,
    'Before',
  ])
  await admin.query(
    'insert into account (id, "userId", "accountId", "providerId", password) values ($1, $2, $2, $3, $4)',
    [randomUUID(), userId, 'credential', await hashPassword(password)],
  )
})
afterAll(async () => {
  try {
    await admin.query('delete from "user" where id = $1', [userId])
  } finally {
    await admin.end()
  }
})

const post = (path: string, body: object, cookie = '') =>
  getAuth().handler(
    new Request(`${origin}/api/auth${path}`, {
      method: 'POST',
      headers: { origin, cookie, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
  )

async function signIn() {
  const response = await post('/sign-in/email', { email, password })
  const cookie = response.headers
    .getSetCookie()
    .map((value) => value.split(';')[0])
    .join('; ')
  expect(cookie).toContain('session_token=')
  return cookie
}

describe('a revoked session', () => {
  it('stops answering at once, also from a browser that kept every cookie', async () => {
    const copied = await signIn()
    const read = () => getAuth().api.getSession({ headers: new Headers({ cookie: copied }) })
    expect((await read())?.user.id).toBe(userId)

    const owner = await signIn()
    expect((await post('/revoke-other-sessions', {}, owner)).status).toBe(200)
    expect(await read()).toBeNull()
  })

  it('cannot change the account or be signed again', async () => {
    const copied = await signIn()
    expect((await post('/update-user', { name: 'Live' }, copied)).status).toBe(200)

    const owner = await signIn()
    expect((await post('/revoke-other-sessions', {}, owner)).status).toBe(200)

    for (const [path, body] of [
      ['/update-user', { name: 'Taken' }],
      ['/update-session', {}],
    ] as const) {
      const response = await post(path, body, copied)
      expect(response.status, path).toBe(401)
      const reissued = response.headers
        .getSetCookie()
        .filter((value) => /session_(data|token)=[^;]/.test(value))
      expect(reissued, path).toEqual([])
    }
    await expect(
      getAuth().api.updateUser({ body: { name: 'Taken' }, headers: { cookie: copied } }),
    ).rejects.toMatchObject({ status: 'UNAUTHORIZED' })
    const stored = await admin.query('select name from "user" where id = $1', [userId])
    expect(stored.rows[0].name).toBe('Live')

    expect((await post('/update-user', { name: 'Owner' }, owner)).status).toBe(200)
  })
})

it('refuses an account name longer than 200 characters', async () => {
  const cookie = await signIn()
  expect((await post('/update-user', { name: 'N'.repeat(200) }, cookie)).status).toBe(200)
  expect((await post('/update-user', { name: 'N'.repeat(201) }, cookie)).status).toBe(400)
})

describe('push subscriptions', () => {
  const tenantId = randomUUID()
  const subscribe = () =>
    admin.query(
      `insert into webpush_subscriptions (tenant_id, user_id, endpoint, p256dh, auth)
       values ($1, $2, $3, 'key', 'auth')`,
      [tenantId, userId, `https://push.example.test/${randomUUID()}`],
    )
  const count = async () =>
    (await admin.query('select 1 from webpush_subscriptions where user_id = $1', [userId])).rowCount

  beforeAll(() =>
    admin.query('insert into tenants (id, slug, name) values ($1, $2, $3)', [
      tenantId,
      tenantId,
      'Push',
    ]),
  )
  afterAll(() => admin.query('delete from tenants where id = $1', [tenantId]))

  it('end when a password change signs out the other devices, and only then', async () => {
    const cookie = await signIn()
    await subscribe()
    const change = (currentPassword: string, newPassword: string, revokeOtherSessions: boolean) =>
      post('/change-password', { currentPassword, newPassword, revokeOtherSessions }, cookie)

    const next = randomUUID()
    expect((await change('wrong-password', next, true)).status).toBe(400)
    expect(await count()).toBe(1)
    expect((await change(password, next, false)).status).toBe(200)
    expect(await count()).toBe(1)
    expect((await change(next, password, true)).status).toBe(200)
    expect(await count()).toBe(0)
  })

  it('end when the password is reset', async () => {
    await subscribe()
    const context = await getAuth().$context
    const token = randomUUID()
    await context.internalAdapter.createVerificationValue({
      identifier: `reset-password:${token}`,
      value: userId,
      expiresAt: new Date(Date.now() + 60_000),
    })
    const response = await post('/reset-password', { token, newPassword: randomUUID() })
    expect(response.status).toBe(200)
    expect(await count()).toBe(0)
  })
})
