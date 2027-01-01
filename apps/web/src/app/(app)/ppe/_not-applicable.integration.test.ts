import { randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { createClient, withTenant } from '@beaconhs/db'
import {
  ppeInspections,
  ppeItems,
  ppeTypeInspectionCriteria,
  ppeTypes,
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
import { submitPpeInspection } from './_inspection-actions'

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

it('leaves an item due after a checklist answered all N/A', async () => {
  as('ppe.inspect')
  const [type] = await admin.db
    .insert(ppeTypes)
    .values({
      tenantId,
      name: 'Harness',
      isInspectable: true,
      inspectionSchedule: { everyDays: 30 },
    })
    .returning()
  const [criterion] = await admin.db
    .insert(ppeTypeInspectionCriteria)
    .values({
      tenantId,
      ppeTypeId: type!.id,
      inspectionKind: 'pre_use',
      question: 'Webbing intact',
      requiresPhoto: false,
      entityOrder: 0,
    })
    .returning()
  const [item] = await admin.db
    .insert(ppeItems)
    .values({ tenantId, typeId: type!.id, nextInspectionDue: '2020-01-01' })
    .returning()
  const inspect = async (answer: string) => {
    const form = new FormData()
    form.set('itemId', item!.id)
    form.set('typeId', type!.id)
    form.set('kind', 'pre_use')
    form.set(`criterion_${criterion!.id}`, answer)
    await expect(submitPpeInspection(form)).rejects.toThrow('redirect /ppe/')
    const [row] = await admin.db.select().from(ppeItems).where(eq(ppeItems.id, item!.id))
    return row!
  }
  expect(await inspect('n_a')).toMatchObject({
    lastInspectionOn: null,
    nextInspectionDue: '2020-01-01',
  })
  const [record] = await admin.db
    .select()
    .from(ppeInspections)
    .where(eq(ppeInspections.itemId, item!.id))
  expect(record).toMatchObject({ result: 'n_a', nextDueOn: null })
  expect((await inspect('pass')).nextInspectionDue).not.toBe('2020-01-01')
})

it('records a super-admin inspection without a synthetic membership id', async () => {
  as('ppe.inspect')
  ctx = {
    ...ctx,
    membership: { id: 'super-admin', displayName: 'Super Admin' },
    isSuperAdmin: true,
  } as RequestContext
  const [type] = await admin.db
    .insert(ppeTypes)
    .values({ tenantId, name: 'Harness admin', isInspectable: true })
    .returning()
  const [criterion] = await admin.db
    .insert(ppeTypeInspectionCriteria)
    .values({
      tenantId,
      ppeTypeId: type!.id,
      inspectionKind: 'pre_use',
      question: 'Webbing intact',
      requiresPhoto: false,
      entityOrder: 0,
    })
    .returning()
  const [item] = await admin.db.insert(ppeItems).values({ tenantId, typeId: type!.id }).returning()
  const form = new FormData()
  form.set('itemId', item!.id)
  form.set('typeId', type!.id)
  form.set('kind', 'pre_use')
  form.set(`criterion_${criterion!.id}`, 'n_a')
  await expect(submitPpeInspection(form)).rejects.toThrow('redirect /ppe/')
  const [record] = await admin.db
    .select()
    .from(ppeInspections)
    .where(eq(ppeInspections.itemId, item!.id))
  expect(record).toMatchObject({
    inspectedByTenantUserId: null,
    inspectorNameSnapshot: 'Super Admin',
  })
})
