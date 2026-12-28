import { randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { createClient, withTenant } from '@beaconhs/db'
import { journalEntries, people, tenants, users } from '@beaconhs/db/schema'
import type { RequestContext } from '@beaconhs/tenant'

const mocks = vi.hoisted(() => ({ ctx: null as unknown, enqueue: vi.fn(), describe: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/auth', () => ({ requireRequestContext: async () => mocks.ctx }))
vi.mock('@/lib/audit', () => ({ recordAudit: vi.fn(), recordAuditInTransaction: vi.fn() }))
vi.mock('@beaconhs/jobs', async (original) => ({
  ...(await original<object>()),
  enqueueEmail: mocks.enqueue,
}))
vi.mock('@/lib/email-sender', () => ({ actingUserEmailIdentity: async () => ({}) }))
import { emailEntry } from './_actions'

for (const url of [process.env.DATABASE_URL, process.env.SUPERADMIN_DATABASE_URL]) {
  if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname))
    throw new Error('This test requires an isolated localhost database')
}
const app = createClient({ url: process.env.DATABASE_URL })
const admin = createClient({ url: process.env.SUPERADMIN_DATABASE_URL })
const tenantId = randomUUID()
const userId = randomUUID()

beforeAll(async () => {
  await admin.db.insert(tenants).values({ id: tenantId, slug: tenantId, name: 'Journals' })
  await admin.db.insert(users).values({ id: userId, name: 'U', email: `${userId}@example.com` })
  mocks.ctx = {
    tenantId,
    userId,
    membership: null,
    isSuperAdmin: true,
    permissions: new Set(['*']),
    scopes: [],
    timezone: 'UTC',
    locale: 'en',
    defaultLocale: 'en',
    db: (run: Parameters<RequestContext['db']>[0]) => withTenant(app.db, tenantId, run),
  }
})
afterAll(async () => {
  await admin.db.delete(tenants).where(eq(tenants.id, tenantId))
  await admin.db.delete(users).where(eq(users.id, userId))
  await Promise.all([app.sql.end(), admin.sql.end()])
})

it('stops repeated recap emails of one entry and leaves other entries alone', async () => {
  const [author] = await admin.db
    .insert(people)
    .values({ tenantId, firstName: 'Ann', lastName: 'Author', email: 'author@example.test' })
    .returning()
  const entries = await admin.db
    .insert(journalEntries)
    .values(
      ['2026-12-01', '2026-12-02'].map((entryDate, i) => ({
        tenantId,
        reference: `J-${i}`,
        entryDate,
        personId: author!.id,
      })),
    )
    .returning()
  const sent: boolean[] = []
  // Two windows' worth, so an hour that ends during the test cannot hide the limit.
  for (let n = 0; n < 7; n += 1) sent.push((await emailEntry(entries[0]!.id)).ok)
  expect(sent.slice(0, 3)).toEqual([true, true, true])
  expect(sent).toContain(false)
  expect(mocks.enqueue.mock.calls.length).toBeLessThanOrEqual(6)
  expect((await emailEntry(entries[1]!.id)).ok).toBe(true)
})
