import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import type { RequestContext } from '@beaconhs/tenant'
const auth = vi.hoisted(() => ({ context: null as RequestContext | null }))
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/auth', () => ({ requireRequestContext: async () => auth.context }))
vi.mock('@/lib/audit', () => ({ recordAudit: vi.fn(), recordAuditInTransaction: vi.fn() }))
vi.mock('@/lib/module-pdf', () => ({ renderModulePdfResponse: async () => new Response('pdf') }))
vi.mock('@/lib/record-email-limit', () => ({ assertRecordEmailAllowed: vi.fn() }))
vi.mock('@beaconhs/jobs', () => ({ enqueueEmail: vi.fn() }))
import { eq } from 'drizzle-orm'
import { createClient, withTenant } from '@beaconhs/db'
import {
  equipmentItems,
  equipmentWorkOrders,
  tenants,
  tenantUsers,
  users,
} from '@beaconhs/db/schema'
import { GET } from './pdf/route'
import { sendWorkOrderEmail } from './_send-email'

const url = process.env.DATABASE_URL,
  adminUrl = process.env.SUPERADMIN_DATABASE_URL
for (const value of [url, adminUrl]) {
  if (!value || !['localhost', '127.0.0.1'].includes(new URL(value).hostname))
    throw new Error('Work order export tests require an isolated localhost database')
}
const app = createClient({ url, max: 2 }),
  admin = createClient({ url: adminUrl, max: 2 })
const tenantId = randomUUID(),
  userId = randomUUID(),
  memberId = randomUUID()
const itemId = randomUUID(),
  live = randomUUID(),
  removed = randomUUID()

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
  await admin.db.insert(tenants).values({ id: tenantId, slug: tenantId, name: 'Work order export' })
  await admin.db.insert(users).values({ id: userId, name: 'M', email: `${userId}@example.test` })
  await admin.db.insert(tenantUsers).values({ id: memberId, tenantId, userId })
  await admin.db.insert(equipmentItems).values({
    id: itemId,
    tenantId,
    name: 'Private lift',
    assetTag: 'A1',
    qrToken: itemId,
  })
  await admin.db.insert(equipmentWorkOrders).values(
    [live, removed].map((id) => ({
      id,
      tenantId,
      itemId,
      reference: id,
      summary: 'Repair',
      deletedAt: id === removed ? new Date() : null,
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

it('exports a deleted work order only as a PDF for an equipment manager', async () => {
  const pdf = async (id: string) =>
    (await GET(new Request('http://localhost/'), { params: Promise.resolve({ id }) })).status
  const email = (id: string) =>
    sendWorkOrderEmail(auth.context!, id, { recipients: ['a@example.test'] })

  signIn('equipment.read.all')
  expect(await pdf(live)).toBe(200)
  expect(await pdf(removed)).toBe(404)
  expect(await email(live)).toEqual({ recipientCount: 1 })
  expect(await email(removed)).toBeNull()

  signIn('equipment.read.all', 'equipment.manage')
  expect(await pdf(removed)).toBe(200)
})
