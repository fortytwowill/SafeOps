import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import type { RequestContext } from '@beaconhs/tenant'

const jobs = vi.hoisted(() => ({ enqueueEmail: vi.fn(async (_job: unknown) => undefined) }))
vi.mock('server-only', () => ({}))
vi.mock('@beaconhs/jobs', () => ({ enqueueEmail: jobs.enqueueEmail }))
vi.mock('@/lib/email-sender', () => ({ actingUserEmailIdentity: async () => ({}) }))

import { eq } from 'drizzle-orm'
import { createClient, withTenant } from '@beaconhs/db'
import {
  inspectionRecords,
  inspectionTypes,
  tenants,
  tenantUsers,
  users,
} from '@beaconhs/db/schema'
import { sendInspectionEmail } from './_send-email'

const url = process.env.DATABASE_URL
const adminUrl = process.env.SUPERADMIN_DATABASE_URL
for (const value of [url, adminUrl]) {
  if (!value || !['localhost', '127.0.0.1'].includes(new URL(value).hostname))
    throw new Error('Inspection email tests require an isolated localhost database')
}
const app = createClient({ url, max: 1 })
const admin = createClient({ url: adminUrl, max: 1 })
const tenantId = randomUUID()
const recordId = randomUUID()
const inspector = { userId: randomUUID(), id: randomUUID() }
const other = { userId: randomUUID(), id: randomUUID() }

const context = (member: typeof inspector, ...permissions: string[]) =>
  ({
    tenantId,
    userId: member.userId,
    membership: { id: member.id },
    personId: null,
    isSuperAdmin: false,
    permissions: new Set(['inspections.update', ...permissions]),
    scopes: [],
    timezone: 'America/Toronto',
    locale: 'en',
    defaultLocale: 'en',
    db: (run: Parameters<RequestContext['db']>[0]) => withTenant(app.db, tenantId, run),
  }) as unknown as RequestContext
const send = (ctx: RequestContext) =>
  sendInspectionEmail(ctx, recordId, { recipients: ['outside@example.test'] })

beforeAll(async () => {
  const typeId = randomUUID()
  await admin.db.insert(tenants).values({ id: tenantId, slug: tenantId, name: 'Email' })
  for (const { userId, id } of [inspector, other]) {
    await admin.db.insert(users).values({ id: userId, name: 'U', email: `${userId}@example.test` })
    await admin.db.insert(tenantUsers).values({ id, tenantId, userId })
  }
  await admin.db.insert(inspectionTypes).values({ id: typeId, tenantId, name: 'Site check' })
  await admin.db.insert(inspectionRecords).values({
    id: recordId,
    tenantId,
    typeId,
    reference: 'INS-1',
    occurredAt: new Date(),
    inspectorTenantUserId: inspector.id,
  })
})
beforeEach(() => vi.clearAllMocks())
afterAll(async () => {
  await admin.db.delete(tenants).where(eq(tenants.id, tenantId))
  for (const { userId } of [inspector, other])
    await admin.db.delete(users).where(eq(users.id, userId))
  await app.sql.end()
  await admin.sql.end()
})

it('does not email an inspection the caller cannot see', async () => {
  await expect(send(context(other, 'inspections.read.self'))).rejects.toThrow(
    'Inspection record was not found',
  )
  expect(jobs.enqueueEmail).not.toHaveBeenCalled()
})

it('emails an inspection the caller owns or may read', async () => {
  await send(context(inspector, 'inspections.read.self'))
  await send(context(other, 'inspections.read.all'))
  expect(jobs.enqueueEmail).toHaveBeenCalledTimes(2)
})
