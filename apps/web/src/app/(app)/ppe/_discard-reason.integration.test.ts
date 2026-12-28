import { randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { createClient, withTenant } from '@beaconhs/db'
import { ppeIssues, ppeItems, ppeTypes, tenants, tenantUsers, users } from '@beaconhs/db/schema'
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
import { bulkDiscardPpe } from './_actions'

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
  await admin.db.insert(tenants).values({ id: tenantId, slug: tenantId, name: 'PPE' })
  await admin.db.insert(users).values({ id: userId, name: 'U', email: `${userId}@example.com` })
  await admin.db.insert(tenantUsers).values({ id: membershipId, tenantId, userId })
})
afterAll(async () => {
  await admin.db.delete(tenants).where(eq(tenants.id, tenantId))
  await admin.db.delete(users).where(eq(users.id, userId))
  await Promise.all([app.sql.end(), admin.sql.end()])
})

it('refuses a discard reason over 1,000 characters before it changes an item', async () => {
  as('ppe.manage')
  const [type] = await admin.db.insert(ppeTypes).values({ tenantId, name: 'Harness' }).returning()
  const [item] = await admin.db.insert(ppeItems).values({ tenantId, typeId: type!.id }).returning()
  const discard = (reason: string) => bulkDiscardPpe({ ppeItemIds: [item!.id], reason })
  expect(await discard('x'.repeat(1_001))).toEqual({
    ok: false,
    error: 'Reason must be 1,000 characters or fewer.',
  })
  const notes = () => admin.db.select({ note: ppeIssues.note }).from(ppeIssues)
  const mine = () => notes().where(eq(ppeIssues.itemId, item!.id))
  expect(await mine()).toEqual([])
  expect(await discard(' Torn webbing ')).toMatchObject({ ok: true, updated: 1 })
  expect(await mine()).toEqual([{ note: 'Torn webbing' }])
})
