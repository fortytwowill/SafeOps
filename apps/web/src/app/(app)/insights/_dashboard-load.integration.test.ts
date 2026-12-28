import { randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { createClient, withTenant } from '@beaconhs/db'
import { insightDashboards, tenants, users, type BhqlQuery } from '@beaconhs/db/schema'
import type { RequestContext } from '@beaconhs/tenant'

vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/auth', () => ({ requireRequestContext: async () => ctx }))
import { createDashboard } from './_actions'
import { loadDashboardCardRenders } from './_data'
import { BUILTIN_QUERIES } from './_widgets'

for (const url of [process.env.DATABASE_URL, process.env.SUPERADMIN_DATABASE_URL]) {
  if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname))
    throw new Error('Insights load tests require an isolated localhost database')
}
const app = createClient({ url: process.env.DATABASE_URL })
const admin = createClient({ url: process.env.SUPERADMIN_DATABASE_URL })
const tenantId = randomUUID()
const userId = randomUUID()
let open = 0
let most = 0
const ctx = {
  tenantId,
  userId,
  membership: null,
  isSuperAdmin: true,
  permissions: new Set(['*']),
  scopes: [],
  timezone: 'UTC',
  locale: 'en',
  db: async (run: Parameters<RequestContext['db']>[0]) => {
    most = Math.max(most, ++open)
    try {
      return await withTenant(app.db, tenantId, run)
    } finally {
      open -= 1
    }
  },
} as unknown as RequestContext

beforeAll(async () => {
  await admin.db.insert(tenants).values({ id: tenantId, slug: tenantId, name: 'Insights load' })
  await admin.db.insert(users).values({ id: userId, name: 'U', email: `${userId}@example.com` })
})
afterAll(async () => {
  await admin.db.delete(tenants).where(eq(tenants.id, tenantId))
  await admin.db.delete(users).where(eq(users.id, userId))
  await Promise.all([app.sql.end(), admin.sql.end()])
})

it('loads many cards on few connections', async () => {
  const [builtin] = Object.values(BUILTIN_QUERIES)
  const cards = Array.from({ length: 12 }, (_, i) => ({
    id: `card-${i}`,
    name: 'Card',
    kind: 'question' as const,
    // A different limit makes each a different query, so the cache cannot hide them.
    query: { ...builtin!.query, limit: 10 + i } as BhqlQuery,
    vizType: builtin!.vizType,
    vizSettings: {},
    config: null,
    trustedSystemCard: true as const,
  }))
  most = 0
  const renders = await loadDashboardCardRenders(ctx, cards)
  expect(renders.map((r) => r.error)).toEqual(Array(12).fill(null))
  expect(most).toBeLessThanOrEqual(4)
})

it('stops at 25 dashboards and frees a place when one is deleted', async () => {
  for (let i = 0; i < 25; i++) expect((await createDashboard(`D${i}`)).ok).toBe(true)
  expect(await createDashboard('Too many')).toMatchObject({ ok: false })
  const [one] = await ctx.db((tx) => tx.select().from(insightDashboards).limit(1))
  await ctx.db((tx) =>
    tx
      .update(insightDashboards)
      .set({ deletedAt: new Date() })
      .where(eq(insightDashboards.id, one!.id)),
  )
  expect((await createDashboard('Fits again')).ok).toBe(true)
})

it('runs a system card with a chosen filter only on sources the viewer may read', async () => {
  const card = {
    id: 'card',
    name: 'Submissions today',
    kind: 'question' as const,
    query: Object.values(BUILTIN_QUERIES).find(
      (b) => b.query.stages[0]?.source === 'app_responses',
    )!.query,
    vizType: 'scalar',
    vizSettings: {},
    config: null,
    trustedSystemCard: true as const,
  }
  const filter = {
    params: [{ key: 'status', label: 'Status', type: 'text' as const }],
    paramMap: { status: [{ cardId: card.id, field: 'status' }] },
  }
  const [plain] = await loadDashboardCardRenders(ctx, [card], filter)
  expect(plain).toMatchObject({ error: null, result: expect.anything() })
  const [filtered] = await loadDashboardCardRenders(ctx, [card], {
    ...filter,
    paramValues: { status: 'submitted' },
  })
  expect(filtered).toMatchObject({ result: null, error: expect.stringContaining('source') })
})
