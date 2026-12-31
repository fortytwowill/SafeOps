import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import type * as AuthModule from '@beaconhs/auth'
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
vi.mock('@beaconhs/auth', async (original) => {
  const actual = (await original()) as typeof AuthModule
  return { ...actual, getAuth: () => ({ api: { updateUser: auth.updateUser } }) }
})

import { eq } from 'drizzle-orm'
import { createClient, withTenant } from '@beaconhs/db'
import { tenants, tenantUsers, users } from '@beaconhs/db/schema'
import { setMyLanguage, updateProfile } from './actions'

const adminUrl = process.env.SUPERADMIN_DATABASE_URL
const appUrl = process.env.DATABASE_URL
for (const value of [adminUrl, appUrl]) {
  if (!value || !['localhost', '127.0.0.1'].includes(new URL(value).hostname))
    throw new Error('Account action tests require an isolated localhost database')
}
const admin = createClient({ url: adminUrl, max: 1 })
const app = createClient({ url: appUrl, max: 4 })
const userId = randomUUID()
const tenantId = randomUUID()
const membershipId = randomUUID()

beforeAll(async () => {
  await admin.db.insert(users).values({ id: userId, name: 'Before', email: `${userId}@e.test` })
  await admin.db
    .insert(tenants)
    .values({ id: tenantId, slug: tenantId, name: 'Language test', enabledLanguages: ['en', 'fr'] })
  await admin.db.insert(tenantUsers).values({ id: membershipId, tenantId, userId })
})
beforeEach(() => {
  auth.context = { userId, membership: null, enabledLocales: ['en'] } as unknown as RequestContext
})
afterAll(async () => {
  await admin.db.delete(tenants).where(eq(tenants.id, tenantId))
  await admin.db.delete(users).where(eq(users.id, userId))
  await admin.sql.end()
  await app.sql.end()
})

const save = (name: string) => {
  const form = new FormData()
  form.set('name', name)
  form.set('timezone', 'America/Toronto')
  return updateProfile(null, form)
}
const storedName = async () =>
  (await admin.db.select().from(users).where(eq(users.id, userId)))[0]!.name

it('saves a header language only when it is enabled for a member', async () => {
  const member = (extra: object = {}) =>
    ({
      userId,
      tenantId,
      membership: { id: membershipId },
      enabledLocales: ['en', 'fr'],
      db: (run: never) => withTenant(app.db, tenantId, run),
      ...extra,
    }) as unknown as RequestContext
  const storedLocale = async () =>
    (await admin.db.select().from(tenantUsers).where(eq(tenantUsers.id, membershipId)))[0]!
      .localeOverride

  auth.context = member()
  expect(await setMyLanguage('es')).toEqual({ error: 'invalidLanguage' })
  auth.context = member({ membership: null })
  expect(await setMyLanguage('fr')).toEqual({ error: 'invalidLanguage' })
  auth.context = member({ impersonation: {} })
  await expect(setMyLanguage('fr')).rejects.toThrow('impersonating')
  expect(await storedLocale()).toBeNull()

  auth.context = member()
  expect(await setMyLanguage('fr')).toEqual({ ok: true })
  expect(await storedLocale()).toBe('fr')
})

it('stores a profile name of at most 200 characters', async () => {
  expect(await save('N'.repeat(201))).toEqual({ error: 'Name must be 200 characters or fewer.' })
  expect(await storedName()).toBe('Before')
  expect(await save('N'.repeat(200))).toEqual({ ok: true })
  expect(await storedName()).toBe('N'.repeat(200))
})
