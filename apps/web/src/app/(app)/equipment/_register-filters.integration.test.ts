import { randomUUID } from 'node:crypto'
import { inspect } from 'node:util'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import type { RequestContext } from '@beaconhs/tenant'
const auth = vi.hoisted(() => ({ context: null as RequestContext | null }))
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/auth', () => ({ requireRequestContext: async () => auth.context }))
vi.mock('@/i18n/generated', () => ({
  GeneratedText: () => null,
  GeneratedValue: () => null,
  EnumLabel: () => null,
}))
vi.mock('@/i18n/generated.server', () => ({
  getGeneratedTranslations: async () => (key: string) => key,
  getGeneratedValueTranslations: async () => (key: string) => key,
  getEnumLabels: async () => (key: string) => key,
}))
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NOT_FOUND')
  },
  redirect: vi.fn(),
}))
import { eq } from 'drizzle-orm'
import { createClient, withTenant } from '@beaconhs/db'
import {
  departments,
  equipmentCategories,
  equipmentTypes,
  tenants,
  tenantUsers,
  users,
} from '@beaconhs/db/schema'
import EquipmentPage from './page'

const url = process.env.DATABASE_URL,
  adminUrl = process.env.SUPERADMIN_DATABASE_URL
for (const value of [url, adminUrl]) {
  if (!value || !['localhost', '127.0.0.1'].includes(new URL(value).hostname))
    throw new Error('Equipment register tests require an isolated localhost database')
}
const app = createClient({ url, max: 2 }),
  admin = createClient({ url: adminUrl, max: 2 })
const tenantId = randomUUID(),
  userId = randomUUID(),
  memberId = randomUUID()

function signIn(...permissions: string[]) {
  auth.context = {
    tenantId,
    userId,
    membership: { id: memberId, displayName: 'Member' },
    personId: null,
    isSuperAdmin: false,
    permissions: new Set(permissions),
    scopes: [],
    timezone: 'UTC',
    locale: 'en',
    db: (run: Parameters<RequestContext['db']>[0]) => withTenant(app.db, tenantId, run),
  } as unknown as RequestContext
}

beforeAll(async () => {
  await admin.db
    .insert(tenants)
    .values({ id: tenantId, slug: tenantId, name: 'Equipment register' })
  await admin.db.insert(users).values({ id: userId, name: 'M', email: `${userId}@example.test` })
  await admin.db.insert(tenantUsers).values({ id: memberId, tenantId, userId })
  await admin.db.insert(departments).values({ tenantId, name: 'Secret department' })
  await admin.db.insert(equipmentTypes).values({ tenantId, name: 'Secret type' })
  await admin.db
    .insert(equipmentCategories)
    .values({ tenantId, name: 'Secret category', slug: 'secret' })
})
afterAll(async () => {
  try {
    await admin.db.delete(tenants).where(eq(tenants.id, tenantId))
    await admin.db.delete(users).where(eq(users.id, userId))
  } finally {
    await app.sql.end()
    await admin.sql.end()
  }
})

it('offers the organisation lists only to someone who can read equipment', async () => {
  const page = async () =>
    inspect(await EquipmentPage({ searchParams: Promise.resolve({}) }), { depth: 20 })
  signIn()
  expect(await page()).not.toContain('Secret')
  signIn('equipment.read.self')
  const shown = await page()
  for (const name of ['Secret department', 'Secret type', 'Secret category'])
    expect(shown).toContain(name)
})
