import { randomUUID } from 'node:crypto'
import { hashPassword } from 'better-auth/crypto'
import { Pool } from 'pg'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'

// There is no Next request here to write cookies into.
vi.mock('better-auth/next-js', () => ({ nextCookies: () => ({ id: 'next-cookies' }) }))
import { getAuth } from './server'

for (const value of [
  process.env.AUTH_DATABASE_URL,
  process.env.SUPERADMIN_DATABASE_URL,
  process.env.REDIS_URL,
])
  if (!value || !['localhost', '127.0.0.1'].includes(new URL(value).hostname))
    throw new Error('Password guess tests require isolated localhost services')

const admin = new Pool({ connectionString: process.env.SUPERADMIN_DATABASE_URL, max: 1 })
const userId = randomUUID()
const email = `${userId}@example.test`
const password = randomUUID()

beforeAll(async () => {
  await admin.query('insert into "user" (id, email, name) values ($1, $2, $3)', [
    userId,
    email,
    'V',
  ])
  await admin.query(
    'insert into account (id, "userId", "accountId", "providerId", password) values ($1, $2, $2, $3, $4)',
    [randomUUID(), userId, 'credential', await hashPassword(password)],
  )
})
afterAll(async () => {
  await admin.query('delete from "user" where id = $1', [userId])
  await admin.end()
})

it('lets a session guess the current password five times, in a direct call too', async () => {
  const { headers } = await getAuth().api.signInEmail({
    body: { email, password },
    returnHeaders: true,
  })
  const cookie = headers
    .getSetCookie()
    .map((value) => value.split(';')[0])
    .join('; ')
  const change = (currentPassword: string) =>
    getAuth().api.changePassword({
      body: { currentPassword, newPassword: password },
      headers: new Headers({ cookie }),
    })

  // The right password never uses up an attempt.
  for (let i = 0; i < 7; i++) await change(password)
  for (let i = 0; i < 5; i++)
    await expect(change('wrong-password')).rejects.toMatchObject({ status: 'BAD_REQUEST' })
  await expect(change(password)).rejects.toMatchObject({ status: 'TOO_MANY_REQUESTS' })
})
