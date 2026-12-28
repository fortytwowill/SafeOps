import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import type { RequestContext } from '@beaconhs/tenant'

const auth = vi.hoisted(() => ({ context: null as RequestContext | null, updateUser: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/auth', () => ({
  requireRequestContext: async () => auth.context,
  getSessionUser: vi.fn(),
}))
vi.mock('@/lib/audit', () => ({ recordAudit: vi.fn(), recordAuditInTransaction: vi.fn() }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/headers', () => ({ headers: async () => new Headers() }))
vi.mock('next-intl/server', () => ({ getTranslations: async () => (key: string) => key }))
vi.mock('@beaconhs/auth', async (original) => ({
  ...(await original<typeof import('@beaconhs/auth')>()),
  getAuth: () => ({ api: { updateUser: auth.updateUser } }),
}))

import { eq } from 'drizzle-orm'
import { createClient } from '@beaconhs/db'
import { users } from '@beaconhs/db/schema'
import { updateProfile } from './actions'

const adminUrl = process.env.SUPERADMIN_DATABASE_URL
if (!adminUrl || !['localhost', '127.0.0.1'].includes(new URL(adminUrl).hostname))
  throw new Error('Account action tests require an isolated localhost database')
const admin = createClient({ url: adminUrl, max: 1 })
const userId = randomUUID()

beforeAll(async () => {
  await admin.db.insert(users).values({ id: userId, name: 'Before', email: `${userId}@e.test` })
})
beforeEach(() => {
  auth.context = { userId, membership: null, enabledLocales: ['en'] } as unknown as RequestContext
})
afterAll(async () => {
  await admin.db.delete(users).where(eq(users.id, userId))
  await admin.sql.end()
})

const save = (name: string) => {
  const form = new FormData()
  form.set('name', name)
  form.set('timezone', 'America/Toronto')
  return updateProfile(null, form)
}
const storedName = async () =>
  (await admin.db.select().from(users).where(eq(users.id, userId)))[0]!.name

it('stores a profile name of at most 200 characters', async () => {
  expect(await save('N'.repeat(201))).toEqual({ error: 'Name must be 200 characters or fewer.' })
  expect(await storedName()).toBe('Before')
  expect(await save('N'.repeat(200))).toEqual({ ok: true })
  expect(await storedName()).toBe('N'.repeat(200))
})
