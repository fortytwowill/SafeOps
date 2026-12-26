import { randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { RequestContext } from '@beaconhs/tenant'

vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/audit', () => ({ recordAudit: vi.fn(), recordAuditInTransaction: vi.fn() }))

import { createClient, withTenant } from '@beaconhs/db'
import { people, ppeItems, ppeTypes, tenants, tenantUsers, users } from '@beaconhs/db/schema'
import { patchEntity } from '@/lib/api/write'
import { recordPpeIssueAction } from './_lib'

const url = process.env.DATABASE_URL,
  adminUrl = process.env.SUPERADMIN_DATABASE_URL
for (const value of [url, adminUrl]) {
  if (!value || !['localhost', '127.0.0.1'].includes(new URL(value).hostname))
    throw new Error('PPE out-of-service tests require an isolated localhost database')
}
const app = createClient({ url, max: 2 }),
  admin = createClient({ url: adminUrl, max: 2 })
const tenantId = randomUUID(),
  userId = randomUUID(),
  memberId = randomUUID(),
  holder = randomUUID(),
  typeId = randomUUID()

const ctx = (...permissions: string[]) =>
  ({
    tenantId,
    userId,
    membership: { id: memberId },
    isSuperAdmin: false,
    permissions: new Set(permissions),
    scopes: [],
    db: (run: Parameters<RequestContext['db']>[0]) => withTenant(app.db, tenantId, run),
  }) as unknown as RequestContext

async function failedItem(status: 'out_of_service' | 'expired' | 'discarded' = 'out_of_service') {
  const id = randomUUID()
  await admin.db
    .insert(ppeItems)
    .values({ id, tenantId, typeId, status, currentHolderPersonId: holder })
  return id
}
async function read(id: string) {
  const [row] = await admin.db
    .select({ status: ppeItems.status, holder: ppeItems.currentHolderPersonId })
    .from(ppeItems)
    .where(eq(ppeItems.id, id))
  return row
}

beforeAll(async () => {
  await admin.db.insert(tenants).values({ id: tenantId, slug: tenantId, name: 'PPE failed' })
  await admin.db.insert(users).values({ id: userId, name: 'F', email: `${userId}@example.test` })
  await admin.db.insert(tenantUsers).values({ id: memberId, tenantId, userId })
  await admin.db.insert(people).values({ id: holder, tenantId, firstName: 'H', lastName: 'H' })
  await admin.db
    .insert(ppeTypes)
    .values({ id: typeId, tenantId, name: 'Harness', category: 'fall_protection' })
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

describe('out-of-service PPE', () => {
  it.each(['return', 'return_to_stock'] as const)(
    '%s takes it from the holder but leaves it out of service',
    async (action) => {
      const itemId = await failedItem()
      await recordPpeIssueAction(ctx('ppe.return', 'ppe.manage'), {
        itemId,
        personId: null,
        action,
      })
      expect(await read(itemId)).toEqual({ status: 'out_of_service', holder: null })
    },
  )

  it('is returned to use by someone allowed to return it to service', async () => {
    const itemId = await failedItem()
    await recordPpeIssueAction(ctx('ppe.return_to_service'), {
      itemId,
      personId: null,
      action: 'return_to_stock',
    })
    expect(await read(itemId)).toEqual({ status: 'in_stock', holder: null })
  })

  it.each(['issued', 'in_stock', 'returned'])(
    'cannot be set to %s by API PATCH',
    async (status) => {
      const itemId = await failedItem()
      await expect(patchEntity(ctx(), 'ppe', itemId, { status })).rejects.toThrow('out of service')
      expect(await read(itemId)).toEqual({ status: 'out_of_service', holder })
    },
  )

  it.each(['expired', 'discarded'] as const)(
    'cannot be laundered back into use through %s',
    async (via) => {
      const manager = ctx('ppe.manage', 'ppe.return', 'ppe.issue')
      const itemId = await failedItem()
      await patchEntity(manager, 'ppe', itemId, { status: via })
      for (const status of ['issued', 'in_stock', 'returned']) {
        await expect(patchEntity(manager, 'ppe', itemId, { status })).rejects.toThrow()
      }
      for (const action of ['return', 'return_to_stock'] as const) {
        await recordPpeIssueAction(manager, { itemId, personId: null, action })
        expect((await read(itemId))?.status).toBe(via)
      }
      await expect(
        recordPpeIssueAction(manager, { itemId, personId: holder, action: 'issue' }),
      ).rejects.toThrow()
    },
  )

  it.each(['expired', 'discarded'] as const)(
    'lets someone allowed to return to service bring %s PPE back to stock',
    async (from) => {
      const inspector = ctx('ppe.return_to_service')
      const viaPage = await failedItem(from)
      await recordPpeIssueAction(inspector, {
        itemId: viaPage,
        personId: null,
        action: 'return_to_stock',
      })
      const viaApi = await failedItem(from)
      await patchEntity(inspector, 'ppe', viaApi, { status: 'in_stock' })
      expect((await read(viaPage))?.status).toBe('in_stock')
      expect((await read(viaApi))?.status).toBe('in_stock')
    },
  )
})
