import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@beaconhs/jobs/rate-limit', () => ({
  consumeRateLimit: async () => ({ allowed: true, remaining: 1, resetAt: new Date() }),
}))
import { eq } from 'drizzle-orm'
import { createClient } from '@beaconhs/db'
import { apiKeys, incidents, tenants } from '@beaconhs/db/schema'
import { DELETE } from '@/app/api/v1/[entity]/[id]/route'

const url = process.env.DATABASE_URL,
  adminUrl = process.env.SUPERADMIN_DATABASE_URL
for (const value of [url, adminUrl]) {
  if (!value || !['localhost', '127.0.0.1'].includes(new URL(value).hostname))
    throw new Error('API incident delete tests require an isolated localhost database')
}
const admin = createClient({ url: adminUrl, max: 2 })
const tenantId = randomUUID()
let incidentId = ''

async function deleteWithKey(permissions: (typeof apiKeys.$inferInsert)['permissions']) {
  const token = `bhs_live_${randomBytes(32).toString('base64url')}`
  await admin.db.insert(apiKeys).values({
    tenantId,
    name: 'Test',
    prefix: token.slice(0, 8),
    keyHash: createHash('sha256').update(token).digest('hex'),
    permissions,
  })
  const response = await DELETE(
    new Request(`http://localhost/api/v1/incidents/${incidentId}`, {
      method: 'DELETE',
      headers: { authorization: `Bearer ${token}`, 'idempotency-key': randomUUID() },
    }),
    { params: Promise.resolve({ entity: 'incidents', id: incidentId }) },
  )
  return response.status
}
const deletedAt = async () =>
  (await admin.db.select().from(incidents).where(eq(incidents.id, incidentId)))[0]!.deletedAt

beforeAll(async () => {
  await admin.db.insert(tenants).values({ id: tenantId, slug: tenantId, name: 'API delete' })
})
beforeEach(async () => {
  incidentId = randomUUID()
  await admin.db.insert(incidents).values({
    id: incidentId,
    tenantId,
    reference: `INC-${incidentId}`,
    title: 'Test',
    type: 'near_miss',
    severity: 'no_injury',
    occurredAt: new Date(),
  })
})
afterAll(async () => {
  try {
    await admin.db.delete(tenants).where(eq(tenants.id, tenantId))
  } finally {
    await admin.sql.end()
  }
})

it('refuses to archive with only the edit right', async () => {
  expect(await deleteWithKey(['incidents.read.all', 'incidents.update'])).toBe(403)
  expect(await deletedAt()).toBeNull()
})

it('does not find an incident outside the key read tier', async () => {
  expect(await deleteWithKey(['incidents.manage'])).toBe(404)
  expect(await deletedAt()).toBeNull()
})

it('archives a visible incident with the manage right', async () => {
  expect(await deleteWithKey(['incidents.read.all', 'incidents.manage'])).toBe(200)
  expect(await deletedAt()).toBeInstanceOf(Date)
})
