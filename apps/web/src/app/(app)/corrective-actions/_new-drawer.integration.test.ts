import { inspect } from 'node:util'
import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import type { RequestContext } from '@beaconhs/tenant'
const auth = vi.hoisted(() => ({ context: null as RequestContext | null }))
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/auth', () => ({ requireRequestContext: async () => auth.context }))
vi.mock('@/components/remote-search-select', () => ({ RemoteSelectField: () => null }))
vi.mock('@/i18n/generated', () => ({ GeneratedText: () => null, GeneratedValue: () => null }))
vi.mock('@/i18n/generated.server', () => ({
  getGeneratedTranslations: async () => (key: string) => key,
  getEnumLabels: async () => (key: string) => key,
}))
import { eq } from 'drizzle-orm'
import { createClient, withTenant } from '@beaconhs/db'
import { incidents, tenants, tenantUsers, users } from '@beaconhs/db/schema'
import { NewCorrectiveActionDrawer } from './_new-drawer'

const url = process.env.DATABASE_URL,
  adminUrl = process.env.SUPERADMIN_DATABASE_URL
for (const value of [url, adminUrl]) {
  if (!value || !['localhost', '127.0.0.1'].includes(new URL(value).hostname))
    throw new Error('Corrective action drawer tests require an isolated localhost database')
}
const app = createClient({ url, max: 2 }),
  admin = createClient({ url: adminUrl, max: 2 })
const tenantId = randomUUID(),
  userId = randomUUID(),
  memberId = randomUUID()
const own = randomUUID(),
  ownDeleted = randomUUID(),
  other = randomUUID()

beforeAll(async () => {
  await admin.db.insert(tenants).values({ id: tenantId, slug: tenantId, name: 'Drawer' })
  await admin.db.insert(users).values({ id: userId, name: 'R', email: `${userId}@example.test` })
  await admin.db.insert(tenantUsers).values({ id: memberId, tenantId, userId })
  await admin.db.insert(incidents).values(
    [own, ownDeleted, other].map((id) => ({
      id,
      tenantId,
      reference: `INC-${id}`,
      title: 'Private title',
      type: 'near_miss' as const,
      severity: 'no_injury' as const,
      occurredAt: new Date(),
      reportedByTenantUserId: id === other ? null : memberId,
      deletedAt: id === ownDeleted ? new Date() : null,
    })),
  )
  auth.context = {
    tenantId,
    userId,
    membership: { id: memberId, displayName: 'Reporter' },
    personId: null,
    isSuperAdmin: false,
    permissions: new Set(['incidents.read.self', 'ca.create']),
    scopes: [],
    timezone: 'UTC',
    locale: 'en',
    db: (run: Parameters<RequestContext['db']>[0]) => withTenant(app.db, tenantId, run),
  } as unknown as RequestContext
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

const drawer = async (presetSourceId: string) =>
  inspect(await NewCorrectiveActionDrawer({ presetSourceType: 'incident', presetSourceId }), {
    depth: 20,
  })

it('names the source incident only to someone who can see it', async () => {
  expect(await drawer(own)).toContain('Private title')
  expect(await drawer(other)).not.toContain('Private title')
  expect(await drawer(ownDeleted)).not.toContain('Private title')
})
