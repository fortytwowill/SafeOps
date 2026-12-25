import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
vi.mock('server-only', () => ({}))
vi.mock('next/headers', () => ({
  headers: async () => new Headers(),
  cookies: async () => ({ set: vi.fn(), get: vi.fn() }),
}))
vi.mock('next/navigation', () => ({
  redirect: (href: string) => {
    throw new Error(`redirect ${href}`)
  },
}))
import { eq } from 'drizzle-orm'
import { createClient } from '@beaconhs/db'
import { sessions, users, verification } from '@beaconhs/db/schema'
import { submitReset } from './actions'
import { getAuth } from '@beaconhs/auth'

const adminUrl = process.env.SUPERADMIN_DATABASE_URL
if (!adminUrl || !['localhost', '127.0.0.1'].includes(new URL(adminUrl).hostname))
  throw new Error('Password reset tests require an isolated localhost database')
const admin = createClient({ url: adminUrl, max: 1 })
const userId = randomUUID(),
  otherId = randomUUID()
const token = randomUUID()
const inOneHour = () => new Date(Date.now() + 60 * 60 * 1000)

beforeAll(async () => {
  for (const id of [userId, otherId]) {
    await admin.db.insert(users).values({ id, name: 'Person', email: `${id}@example.test` })
    await admin.db.insert(sessions).values(
      ['phone', 'laptop'].map((device) => ({
        id: randomUUID(),
        token: `${device}-${id}`,
        userId: id,
        expiresAt: inOneHour(),
      })) as (typeof sessions.$inferInsert)[],
    )
  }
  await admin.db.insert(verification).values({
    id: randomUUID(),
    identifier: `reset-password:${token}`,
    value: userId,
    expiresAt: inOneHour(),
  } as typeof verification.$inferInsert)
})
afterAll(async () => {
  for (const id of [userId, otherId]) await admin.db.delete(users).where(eq(users.id, id))
  await admin.sql.end()
})
const sessionsOf = (id: string) =>
  admin.db.select({ id: sessions.id }).from(sessions).where(eq(sessions.userId, id))

it('signs the person out everywhere once a new password is set', async () => {
  const form = new FormData()
  form.set('token', token)
  form.set('password', 'a-brand-new-password')
  form.set('confirmPassword', 'a-different-password')
  expect(await submitReset(null, form)).toEqual({ error: 'Passwords do not match.' })
  expect(await sessionsOf(userId)).toHaveLength(2)

  form.set('confirmPassword', 'a-brand-new-password')
  await expect(submitReset(null, form)).rejects.toThrow('redirect /login?reset=1')
  expect(await sessionsOf(userId)).toHaveLength(0)
  expect(await sessionsOf(otherId)).toHaveLength(2)
})

// The test above seeds a plain identifier: a link sent before hashing still works.
it('stores new reset tokens hashed', async () => {
  const { internalAdapter } = await getAuth().$context
  const identifier = `reset-password:${randomUUID()}`
  await internalAdapter.createVerificationValue({
    identifier,
    value: otherId,
    expiresAt: inOneHour(),
  })
  const stored = await admin.db
    .select({ identifier: verification.identifier })
    .from(verification)
    .where(eq(verification.value, otherId))
  expect(stored).toHaveLength(1)
  expect(stored[0]!.identifier).not.toBe(identifier)
  expect(await internalAdapter.findVerificationValue(identifier)).toMatchObject({ value: otherId })
  await admin.db.delete(verification).where(eq(verification.value, otherId))
})
