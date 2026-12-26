import { randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { RequestContext } from '@beaconhs/tenant'

const auth = vi.hoisted(() => ({ context: null as RequestContext | null }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/auth', () => ({ requireRequestContext: async () => auth.context }))
vi.mock('@/lib/audit', () => ({ recordAudit: vi.fn(), recordAuditInTransaction: vi.fn() }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))

import { createClient, withTenant } from '@beaconhs/db'
import {
  people,
  ppeIssues,
  ppeItems,
  ppeTypes,
  tenants,
  tenantUsers,
  users,
} from '@beaconhs/db/schema'
import { bulkIssuePpeToPerson } from './_actions'

const url = process.env.DATABASE_URL,
  adminUrl = process.env.SUPERADMIN_DATABASE_URL
for (const value of [url, adminUrl]) {
  if (!value || !['localhost', '127.0.0.1'].includes(new URL(value).hostname))
    throw new Error('PPE bulk issue tests require an isolated localhost database')
}
const app = createClient({ url, max: 2 }),
  admin = createClient({ url: adminUrl, max: 2 })
const tenantId = randomUUID(),
  userId = randomUUID(),
  memberId = randomUUID(),
  holder = randomUUID(),
  typeId = randomUUID()
const item = { stock: randomUUID(), failed: randomUUID() }

beforeAll(async () => {
  await admin.db.insert(tenants).values({ id: tenantId, slug: tenantId, name: 'PPE bulk' })
  await admin.db.insert(users).values({ id: userId, name: 'F', email: `${userId}@example.test` })
  await admin.db.insert(tenantUsers).values({ id: memberId, tenantId, userId })
  await admin.db.insert(people).values({ id: holder, tenantId, firstName: 'H', lastName: 'H' })
  await admin.db
    .insert(ppeTypes)
    .values({ id: typeId, tenantId, name: 'Harness', category: 'fall_protection' })
  await admin.db.insert(ppeItems).values([
    { id: item.stock, tenantId, typeId, status: 'in_stock' },
    { id: item.failed, tenantId, typeId, status: 'out_of_service' },
  ])
  auth.context = {
    tenantId,
    userId,
    membership: { id: memberId, displayName: 'Foreman' },
    isSuperAdmin: false,
    permissions: new Set(['ppe.issue']),
    scopes: [],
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

describe('bulk PPE issue', () => {
  it('skips out-of-service items and leaves them out of service', async () => {
    await expect(
      bulkIssuePpeToPerson({ ppeItemIds: [item.stock, item.failed], personId: holder }),
    ).resolves.toEqual({ ok: true, updated: 1, skipped: 1 })

    const rows = await admin.db
      .select({ id: ppeItems.id, status: ppeItems.status, holder: ppeItems.currentHolderPersonId })
      .from(ppeItems)
      .where(eq(ppeItems.tenantId, tenantId))
    expect(rows).toEqual(
      expect.arrayContaining([
        { id: item.stock, status: 'issued', holder },
        { id: item.failed, status: 'out_of_service', holder: null },
      ]),
    )
    const ledger = await admin.db
      .select({ itemId: ppeIssues.itemId })
      .from(ppeIssues)
      .where(eq(ppeIssues.tenantId, tenantId))
    expect(ledger).toEqual([{ itemId: item.stock }])
  })
})
