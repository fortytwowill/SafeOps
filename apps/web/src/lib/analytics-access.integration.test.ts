import { randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { createClient, withTenant } from '@beaconhs/db'
import { tenants, type BhqlQuery } from '@beaconhs/db/schema'
import type { RequestContext } from '@beaconhs/tenant'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/auth', () => ({ requireRequestContext: async () => null }))
import { runAuthorizedBhql } from './analytics-access'
import { loadAuthorizedReportCatalog } from './report-catalog'

for (const url of [process.env.DATABASE_URL, process.env.SUPERADMIN_DATABASE_URL]) {
  if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname))
    throw new Error('Analytics access tests require an isolated localhost database')
}
const app = createClient({ url: process.env.DATABASE_URL })
const admin = createClient({ url: process.env.SUPERADMIN_DATABASE_URL })
const tenantId = randomUUID()
const reader = (...permissions: string[]) =>
  ({
    tenantId,
    userId: randomUUID(),
    membership: null,
    isSuperAdmin: false,
    permissions: new Set(['insights.read', 'reports.read', ...permissions]),
    scopes: [],
    timezone: 'UTC',
    db: (run: Parameters<RequestContext['db']>[0]) => withTenant(app.db, tenantId, run),
  }) as unknown as RequestContext
const count = {
  version: 'bhql/1',
  display: 'table',
  stages: [{ source: 'incidents', aggregations: [{ fn: 'count', alias: 'count' }] }],
} as BhqlQuery

beforeAll(async () => {
  await admin.db.insert(tenants).values({ id: tenantId, slug: tenantId, name: 'Analytics access' })
})
afterAll(async () => {
  await admin.db.delete(tenants).where(eq(tenants.id, tenantId))
  await Promise.all([app.sql.end(), admin.sql.end()])
})

it('refuses a card over a module the reader cannot see in full', async () => {
  await expect(runAuthorizedBhql(reader('incidents.read.site'), count)).rejects.toThrow(/source/i)
  await expect(runAuthorizedBhql(reader('incidents.read.all'), count)).resolves.toMatchObject({
    rows: [{ count: 0 }],
  })
})

it('keeps organisation-wide built-in cards for every Insights reader', async () => {
  await expect(
    runAuthorizedBhql(reader(), count, { trustedSystemCard: true }),
  ).resolves.toBeTruthy()
})

it('offers reports the same sources', async () => {
  const keys = async (ctx: RequestContext) =>
    (await loadAuthorizedReportCatalog(ctx)).entities.map((entity) => entity.key)
  expect(await keys(reader('incidents.read.site'))).not.toContain('incidents')
  expect(await keys(reader('incidents.read.all'))).toContain('incidents')
})
