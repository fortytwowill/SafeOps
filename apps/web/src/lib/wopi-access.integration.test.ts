import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'

const auth = vi.hoisted(() => ({ session: null as null | { session: { id: string } } }))
vi.mock('server-only', () => ({}))
vi.mock('next/headers', () => ({ headers: async () => new Headers() }))
vi.mock('@beaconhs/auth', () => ({
  getAuth: () => ({ api: { getSession: async () => auth.session } }),
}))
import { eq } from 'drizzle-orm'
import { createClient } from '@beaconhs/db'
import { sessions, tenants, users } from '@beaconhs/db/schema'
import { verifyWopiToken } from './wopi'
import { mintSessionWopiToken, wopiPrincipalIsAuthorized } from './wopi-access'

const adminUrl = process.env.SUPERADMIN_DATABASE_URL
if (!adminUrl || !['localhost', '127.0.0.1'].includes(new URL(adminUrl).hostname))
  throw new Error('Editor grant tests require an isolated localhost database')
const admin = createClient({ url: adminUrl, max: 1 })
const tenantId = randomUUID(),
  userId = randomUUID(),
  sessionId = randomUUID(),
  attachmentId = randomUUID()
const future = new Date(Date.now() + 3_600_000)

beforeAll(async () => {
  await admin.db.insert(tenants).values({ id: tenantId, slug: tenantId, name: 'Editor' })
  await admin.db
    .insert(users)
    .values({ id: userId, name: 'A', email: `${userId}@example.test`, isSuperAdmin: true })
  await admin.db
    .insert(sessions)
    .values({ id: sessionId, userId, token: randomUUID(), expiresAt: future })
})
afterAll(async () => {
  await admin.db.delete(tenants).where(eq(tenants.id, tenantId))
  await admin.db.delete(users).where(eq(users.id, userId))
  await admin.sql.end()
})

it('ends an editor token with the session it was opened from', async () => {
  const input = {
    attachmentId,
    tenantId,
    userId,
    userName: 'A',
    target: 'document',
    targetId: randomUUID(),
    audience: 'document',
    courseId: null,
    enrollmentId: null,
    lessonId: null,
    canWrite: true,
    activeRoleId: null,
  } as const
  await expect(mintSessionWopiToken(input)).rejects.toThrow('Sign in again')

  auth.session = { session: { id: sessionId } }
  const { token } = await mintSessionWopiToken(input)
  const grant = verifyWopiToken(token, attachmentId)!
  expect(await wopiPrincipalIsAuthorized(grant)).toBe(true)

  await admin.db
    .update(sessions)
    .set({ expiresAt: new Date(Date.now() - 1) })
    .where(eq(sessions.id, sessionId))
  expect(await wopiPrincipalIsAuthorized(grant)).toBe(false)

  await admin.db.update(sessions).set({ expiresAt: future }).where(eq(sessions.id, sessionId))
  await admin.db.delete(sessions).where(eq(sessions.id, sessionId))
  expect(await wopiPrincipalIsAuthorized(grant)).toBe(false)
})
