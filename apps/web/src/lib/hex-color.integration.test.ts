import { randomUUID } from 'node:crypto'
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
vi.mock('@/lib/audit', () => ({ recordAudit: vi.fn(), recordAuditInTransaction: vi.fn() }))
import { eq } from 'drizzle-orm'
import { createClient, withTenant } from '@beaconhs/db'
import { hazidHazardTypes, personGroups, tenants, tenantUsers, users } from '@beaconhs/db/schema'
import { createHazardType, updateHazardType } from '@/app/(app)/hazard-assessments/_actions'
import { createGroup } from '@/app/(app)/people/_actions/groups'

const url = process.env.DATABASE_URL,
  adminUrl = process.env.SUPERADMIN_DATABASE_URL
for (const value of [url, adminUrl]) {
  if (!value || !['localhost', '127.0.0.1'].includes(new URL(value).hostname))
    throw new Error('Colour tests require an isolated localhost database')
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
  await admin.db.insert(tenants).values({ id: tenantId, slug: tenantId, name: 'Colour' })
  await admin.db.insert(users).values({ id: userId, name: 'M', email: `${userId}@example.test` })
  await admin.db.insert(tenantUsers).values({ id: memberId, tenantId, userId })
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

const CSS = 'red;background:url(https://evil.example/x)'
const form = (values: Record<string, string>) => {
  const data = new FormData()
  for (const [key, value] of Object.entries(values)) data.set(key, value)
  return data
}

it('stores only a hex colour', async () => {
  signIn('admin.settings.manage', 'admin.org.manage')
  await createHazardType(form({ name: 'Heat', color: CSS }))
  const hazard = async () =>
    (
      await admin.db.select().from(hazidHazardTypes).where(eq(hazidHazardTypes.tenantId, tenantId))
    )[0]!
  expect((await hazard()).color).toBe('#64748b')
  await updateHazardType(form({ id: (await hazard()).id, name: 'Heat', color: '#AA0000' }))
  await updateHazardType(form({ id: (await hazard()).id, name: 'Heat', color: CSS }))
  expect((await hazard()).color).toBe('#AA0000')

  await createGroup(form({ name: 'Crew', color: CSS }))
  const [group] = await admin.db
    .select()
    .from(personGroups)
    .where(eq(personGroups.tenantId, tenantId))
  expect(group!.color).toBeNull()
})
