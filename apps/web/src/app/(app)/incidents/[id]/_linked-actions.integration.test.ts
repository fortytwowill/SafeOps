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
vi.mock('next-intl/server', () => ({ getTranslations: async () => (key: string) => key }))
import { eq } from 'drizzle-orm'
import { createClient, withTenant } from '@beaconhs/db'
import { correctiveActions, incidents, tenants, tenantUsers, users } from '@beaconhs/db/schema'
import IncidentDetailPage from './page'

const url = process.env.DATABASE_URL,
  adminUrl = process.env.SUPERADMIN_DATABASE_URL
for (const value of [url, adminUrl]) {
  if (!value || !['localhost', '127.0.0.1'].includes(new URL(value).hostname))
    throw new Error('Linked actions tests require an isolated localhost database')
}
const app = createClient({ url, max: 2 }),
  admin = createClient({ url: adminUrl, max: 2 })
const tenantId = randomUUID(),
  userId = randomUUID(),
  memberId = randomUUID()
const incidentId = randomUUID(),
  otherId = randomUUID()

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
    defaultLocale: 'en',
    db: (run: Parameters<RequestContext['db']>[0]) => withTenant(app.db, tenantId, run),
  } as unknown as RequestContext
}

beforeAll(async () => {
  await admin.db.insert(tenants).values({ id: tenantId, slug: tenantId, name: 'Linked actions' })
  await admin.db.insert(users).values({ id: userId, name: 'M', email: `${userId}@example.test` })
  await admin.db.insert(tenantUsers).values({ id: memberId, tenantId, userId })
  await admin.db.insert(incidents).values(
    [incidentId, otherId].map((id) => ({
      id,
      tenantId,
      reference: id,
      title: 'Test',
      type: 'near_miss' as const,
      severity: 'no_injury' as const,
      occurredAt: new Date(),
      reportedByTenantUserId: memberId,
    })),
  )
  await admin.db.insert(correctiveActions).values(
    ['Mine', 'Hidden', 'Removed'].map((title) => ({
      tenantId,
      reference: title,
      title: `${title} action`,
      sourceEntityType: 'incident',
      sourceEntityId: incidentId,
      ownerTenantUserId: title === 'Mine' ? memberId : null,
      deletedAt: title === 'Removed' ? new Date() : null,
    })),
  )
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

const page = (drawer?: string) =>
  IncidentDetailPage({
    params: Promise.resolve({ id: incidentId }),
    searchParams: Promise.resolve({ drawer }),
  })

it('lists only live corrective actions the viewer can read', async () => {
  const shown = async () => inspect(await page(), { depth: 40 })
  signIn('incidents.read.all', 'ca.read.self')
  const own = await shown()
  expect(own).toContain('Mine action')
  expect(own).not.toContain('Hidden action')
  signIn('incidents.read.all', 'ca.read.all')
  const all = await shown()
  expect(all).toContain('Hidden action')
  expect(all).not.toContain('Removed action')
})
