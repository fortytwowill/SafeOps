import { randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { createClient, withTenant } from '@beaconhs/db'
import { tenants, users, webpushSubscriptions } from '@beaconhs/db/schema'
import type { RequestContext } from '@beaconhs/tenant'

const mocks = vi.hoisted(() => ({ ctx: null as unknown }))
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/auth', () => ({ requireRequestContext: async () => mocks.ctx }))
vi.mock('@/lib/audit', () => ({ recordAudit: vi.fn(), recordAuditInTransaction: vi.fn() }))
vi.mock('@beaconhs/jobs/web-push', async (original) => ({
  ...(await original<object>()),
  validateWebPushSubscriptionForPersistence: async (subscription: unknown) => subscription,
  vapidDetailsFromEnv: () => ({ subject: 's', publicKey: 'p', privateKey: 'k' }),
}))
import { savePushSubscription, sendTestPush } from './push-actions'

for (const url of [process.env.DATABASE_URL, process.env.SUPERADMIN_DATABASE_URL]) {
  if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname))
    throw new Error('This test requires an isolated localhost database')
}
const app = createClient({ url: process.env.DATABASE_URL })
const admin = createClient({ url: process.env.SUPERADMIN_DATABASE_URL })
const tenantId = randomUUID()
const userId = randomUUID()

beforeAll(async () => {
  await admin.db.insert(tenants).values({ id: tenantId, slug: tenantId, name: 'Notifications' })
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

const endpoint = (n: number) => `https://push.example.test/${userId}/${n}`

it('keeps the ten devices enrolled last', async () => {
  for (let n = 0; n < 12; n += 1) {
    expect(await savePushSubscription({ endpoint: endpoint(n), p256dh: 'k', auth: 'a' })).toEqual({
      ok: true,
    })
  }
  const rows = await admin.db
    .select({ endpoint: webpushSubscriptions.endpoint })
    .from(webpushSubscriptions)
    .where(eq(webpushSubscriptions.userId, userId))
  expect(rows.map((row) => row.endpoint).sort()).toEqual(
    Array.from({ length: 10 }, (_, n) => endpoint(n + 2)).sort(),
  )
})

it('stops a person who keeps sending test notifications', async () => {
  await admin.db.delete(webpushSubscriptions).where(eq(webpushSubscriptions.userId, userId))
  const errors: string[] = []
  // Two windows' worth, so a minute that ends during the test cannot hide the limit.
  for (let n = 0; n < 11; n += 1) errors.push((await sendTestPush()).error!)
  expect(errors[0]).toContain('No subscribed devices')
  expect(errors.at(-1)).toContain('Too many test notifications')
})
