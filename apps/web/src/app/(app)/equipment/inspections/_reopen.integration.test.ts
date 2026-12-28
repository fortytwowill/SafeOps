import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import type { RequestContext } from '@beaconhs/tenant'
const auth = vi.hoisted(() => ({ context: null as RequestContext | null }))
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/auth', () => ({ requireRequestContext: async () => auth.context }))
import { eq } from 'drizzle-orm'
import { createClient, withTenant } from '@beaconhs/db'
import {
  equipmentInspectionRecordCriteria,
  equipmentInspectionRecords,
  tenants,
  tenantUsers,
  users,
} from '@beaconhs/db/schema'
import { reopenEquipmentInspection } from './_actions'

const url = process.env.DATABASE_URL,
  adminUrl = process.env.SUPERADMIN_DATABASE_URL
for (const value of [url, adminUrl]) {
  if (!value || !['localhost', '127.0.0.1'].includes(new URL(value).hostname))
    throw new Error('Inspection reopen tests require an isolated localhost database')
}
const app = createClient({ url, max: 2 }),
  admin = createClient({ url: adminUrl, max: 2 })
const tenantId = randomUUID(),
  userId = randomUUID(),
  memberId = randomUUID()
const recordId = randomUUID()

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
  await admin.db.insert(tenants).values({ id: tenantId, slug: tenantId, name: 'Inspection reopen' })
  await admin.db.insert(users).values({ id: userId, name: 'M', email: `${userId}@example.test` })
  await admin.db.insert(tenantUsers).values({ id: memberId, tenantId, userId })
  await admin.db.insert(equipmentInspectionRecords).values({
    id: recordId,
    tenantId,
    reference: 'EQI-1',
    isRental: true,
    equipmentNameSnapshot: 'Rented lift',
    occurredAt: new Date(),
  })
  await admin.db.insert(equipmentInspectionRecordCriteria).values({
    tenantId,
    recordId,
    questionTextSnapshot: 'Brakes',
    answer: 'pass',
    sequence: 0,
  })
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

const reopen = async (values: Partial<typeof equipmentInspectionRecords.$inferInsert>) => {
  await admin.db
    .update(equipmentInspectionRecords)
    .set({ status: 'submitted', locked: false, submittedByTenantUserId: memberId, ...values })
    .where(eq(equipmentInspectionRecords.id, recordId))
  const form = new FormData()
  form.set('recordId', recordId)
  await reopenEquipmentInspection(form).catch(() => undefined)
  const [row] = await admin.db
    .select()
    .from(equipmentInspectionRecords)
    .where(eq(equipmentInspectionRecords.id, recordId))
  return row!.status === 'in_progress'
}

it('reopens only your own submission, unless you manage equipment', async () => {
  signIn('equipment.inspect', 'equipment.read.all')
  expect(await reopen({})).toBe(true)
  expect(await reopen({ submittedByTenantUserId: null })).toBe(false)
  expect(await reopen({ status: 'closed' })).toBe(false)
  expect(await reopen({ locked: true })).toBe(false)

  signIn('equipment.inspect', 'equipment.read.all', 'equipment.manage')
  expect(await reopen({ status: 'closed', locked: true, submittedByTenantUserId: null })).toBe(true)
})
