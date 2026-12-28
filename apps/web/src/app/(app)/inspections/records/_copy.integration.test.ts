import { randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { createClient, withTenant } from '@beaconhs/db'
import {
  inspectionRecords,
  inspectionTypes,
  tenants,
  tenantUsers,
  users,
} from '@beaconhs/db/schema'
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
import { copyInspection } from './_actions'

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
  await admin.db.insert(tenants).values({ id: tenantId, slug: tenantId, name: 'Inspections' })
  await admin.db.insert(users).values({ id: userId, name: 'U', email: `${userId}@example.com` })
  await admin.db.insert(tenantUsers).values({ id: membershipId, tenantId, userId })
})
afterAll(async () => {
  await admin.db.delete(tenants).where(eq(tenants.id, tenantId))
  await admin.db.delete(users).where(eq(users.id, userId))
  await Promise.all([app.sql.end(), admin.sql.end()])
})

const form = (values: Record<string, string>) => {
  const data = new FormData()
  for (const [key, value] of Object.entries(values)) data.set(key, value)
  return data
}

it('copies an inspection only while its type is published', async () => {
  as('inspections.create', 'inspections.read.all')
  const [type] = await admin.db
    .insert(inspectionTypes)
    .values({ tenantId, name: 'Site check', isPublished: true })
    .returning()
  const [source] = await admin.db
    .insert(inspectionRecords)
    .values({ tenantId, reference: 'INS-1', typeId: type!.id, occurredAt: new Date() })
    .returning()
  const copy = () => copyInspection(form({ id: source!.id }))
  const change = (patch: Partial<typeof inspectionTypes.$inferInsert>) =>
    admin.db.update(inspectionTypes).set(patch).where(eq(inspectionTypes.id, type!.id))

  await expect(copy()).rejects.toThrow('redirect /inspections/records/')
  await change({ isPublished: false })
  await expect(copy()).rejects.toThrow('Published inspection type not found')
  await change({ isPublished: true, deletedAt: new Date() })
  await expect(copy()).rejects.toThrow('Published inspection type not found')
})
