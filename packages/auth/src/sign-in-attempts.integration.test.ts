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
]) {
  if (!value || !['localhost', '127.0.0.1'].includes(new URL(value).hostname))
    throw new Error('Sign-in attempt tests require isolated localhost services')
}

const admin = new Pool({ connectionString: process.env.SUPERADMIN_DATABASE_URL, max: 1 })
const origin = new URL(process.env.BETTER_AUTH_URL ?? 'http://localhost:3000').origin
const password = randomUUID()
const userId = randomUUID()
const email = `${userId}@example.test`

/** Each attempt comes from another address. */
let host = 0
const signIn = (address: string, secret: string) =>
  getAuth().handler(
    new Request(`${origin}/api/auth/sign-in/email`, {
      method: 'POST',
      headers: {
        origin,
        'content-type': 'application/json',
        'accept-language': 'fr',
        'x-forwarded-for': `203.0.113.${++host}`,
      },
      body: JSON.stringify({ email: address, password: secret }),
    }),
  )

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
