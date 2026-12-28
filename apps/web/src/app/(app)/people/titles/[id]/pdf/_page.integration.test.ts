import { randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { createClient, withTenant } from '@beaconhs/db'
import { personTitles, tenants, tenantUsers, users } from '@beaconhs/db/schema'
import type { RequestContext } from '@beaconhs/tenant'

let ctx: RequestContext
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', () => ({
  redirect: (path: string) => {
    throw new Error(`redirect ${path}`)
  },
}))
vi.mock('@/lib/auth', () => ({ requireRequestContext: async () => ctx }))
vi.mock('@/i18n/generated.server', () => ({
  getGeneratedTranslations: async () => (id: string) => id,
  getGeneratedValueTranslations: async () => (value: string) => value,
}))
import TitlePdfPage from './page'

for (const url of [process.env.DATABASE_URL, process.env.SUPERADMIN_DATABASE_URL]) {
  if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname))
    throw new Error('This test requires an isolated localhost database')
}
const app = createClient({ url: process.env.DATABASE_URL })
const admin = createClient({ url: process.env.SUPERADMIN_DATABASE_URL })
const tenantId = randomUUID()
const userId = randomUUID()
const membershipId = randomUUID()

function as(...permissions: string[]) {
  ctx = {
    tenantId,
    userId,
    membership: { id: membershipId, displayName: 'U' },
    personId: null,
    isSuperAdmin: false,
    permissions: new Set(permissions),
    scopes: [],
    timezone: 'UTC',
    locale: 'en',
    defaultLocale: 'en',
    db: (run: Parameters<RequestContext['db']>[0]) => withTenant(app.db, tenantId, run),
  } as unknown as RequestContext
}

beforeAll(async () => {
  await admin.db.insert(tenants).values({ id: tenantId, slug: tenantId, name: 'People' })
  await admin.db.insert(users).values({ id: userId, name: 'U', email: `${userId}@example.com` })
  await admin.db.insert(tenantUsers).values({ id: membershipId, tenantId, userId })
})
afterAll(async () => {
  await admin.db.delete(tenants).where(eq(tenants.id, tenantId))
  await admin.db.delete(users).where(eq(users.id, userId))
  await Promise.all([app.sql.end(), admin.sql.end()])
})

it('prints a job title only for people who manage the directory', async () => {
  const [title] = await admin.db
    .insert(personTitles)
    .values({ tenantId, name: 'Welder' })
    .returning()
  const print = () => TitlePdfPage({ params: Promise.resolve({ id: title!.id }) })
  as()
  await expect(print()).rejects.toThrow('redirect /people')
  as('admin.org.manage', 'people.manage', 'admin.users.manage')
  expect(await print()).toBeTruthy()
})
