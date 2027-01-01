import { randomUUID } from 'node:crypto'
import { eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { createClient, withTenant } from '@beaconhs/db'
import { notifications, tenants, users } from '@beaconhs/db/schema'
import type { RequestContext } from '@beaconhs/tenant'

const mocks = vi.hoisted(() => ({ ctx: null as unknown }))
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/auth', () => ({ requireRequestContext: async () => mocks.ctx }))
vi.mock('@/lib/audit', () => ({ recordAudit: vi.fn(), recordAuditInTransaction: vi.fn() }))
vi.mock('@/i18n/generated.server', () => ({ getEnumLabels: async () => (value: string) => value }))
import { fetchInboxPage, fetchInboxTodos } from './actions'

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

it('searches the inbox with at most 200 characters', async () => {
  const title = 'a'.repeat(200)
  await admin.db
    .insert(notifications)
    .values({ tenantId, userId, category: 'system', type: 'test', title, occurredAt: new Date() })
  const page = await fetchInboxPage({
    filter: { kind: 'all', q: title + 'b'.repeat(100_000) },
  } as Parameters<typeof fetchInboxPage>[0])
  expect(JSON.stringify(page)).toContain(title)
})
it('keeps rows separated by microseconds across inbox pages', async () => {
  const olderId = randomUUID()
  const newerId = randomUUID()
  await admin.db.insert(notifications).values([
    {
      id: olderId,
      tenantId,
      userId,
      category: 'system',
      type: 'test',
      title: 'older',
      occurredAt: new Date('2099-01-01T00:00:00.000Z'),
    },
    {
      id: newerId,
      tenantId,
      userId,
      category: 'system',
      type: 'test',
      title: 'newer',

      occurredAt: new Date('2099-01-01T00:00:00.000Z'),
    },
  ])
  await admin.db.execute(sql`
    update ${notifications}
    set occurred_at = case
      when ${notifications.id} = ${olderId} then '2099-01-01T00:00:00.000001Z'::timestamptz
      else '2099-01-01T00:00:00.000002Z'::timestamptz
    end
    where ${notifications.id} in (${olderId}, ${newerId})
  `)

  const first = await fetchInboxPage()
  const newest = first.items.find((item) => item.id === newerId)!
  const next = await fetchInboxPage({ cursor: { occurredAt: newest.cursorAt, id: newest.id } })
  expect(next.items.map((item) => item.id)).toContain(olderId)
})

it('does not query corrective actions with the synthetic super-admin membership id', async () => {
  const ctx = mocks.ctx as RequestContext
  ctx.membership = { id: 'super-admin', displayName: 'Super Admin' } as RequestContext['membership']
  try {
    await expect(fetchInboxTodos()).resolves.toEqual([])
  } finally {
    ctx.membership = null
  }
})
