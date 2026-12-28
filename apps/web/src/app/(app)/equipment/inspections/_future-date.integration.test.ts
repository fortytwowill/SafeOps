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
import { finaliseEquipmentInspection } from './_lib'

const url = process.env.DATABASE_URL,
  adminUrl = process.env.SUPERADMIN_DATABASE_URL
for (const value of [url, adminUrl]) {
  if (!value || !['localhost', '127.0.0.1'].includes(new URL(value).hostname))
    throw new Error('Inspection date tests require an isolated localhost database')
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
  await admin.db.insert(tenants).values({ id: tenantId, slug: tenantId, name: 'Inspection date' })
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

it('submits an inspection only once its date has come', async () => {
  signIn('equipment.inspect', 'equipment.read.all')
  const submitAt = async (occurredAt: Date) => {
    await admin.db
      .update(equipmentInspectionRecords)
      .set({ occurredAt })
      .where(eq(equipmentInspectionRecords.id, recordId))
    return finaliseEquipmentInspection(auth.context!, recordId)
  }
  expect(await submitAt(new Date(Date.now() + 86_400_000))).toEqual({
    ok: false,
    error: 'The inspection date cannot be in the future.',
  })
  expect(await submitAt(new Date())).toMatchObject({ ok: true })
})
