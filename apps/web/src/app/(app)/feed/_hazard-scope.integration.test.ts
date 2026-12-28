import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
vi.mock('server-only', () => ({}))
import { eq } from 'drizzle-orm'
import { createClient, withTenant } from '@beaconhs/db'
import { hazidAssessments, orgUnits, tenants, tenantUsers, users } from '@beaconhs/db/schema'
import type { RequestContext } from '@beaconhs/tenant'
import { getFeed, getFeedSummary } from './_data'

const url = process.env.DATABASE_URL
const adminUrl = process.env.SUPERADMIN_DATABASE_URL
for (const value of [url, adminUrl]) {
  if (!value || !['localhost', '127.0.0.1'].includes(new URL(value).hostname)) {
    throw new Error('Feed tests require an isolated localhost database')
  }
}
const app = createClient({ url, max: 2 })
const admin = createClient({ url: adminUrl, max: 2 })
const tenantId = randomUUID()
const siteId = randomUUID()
const me = { user: randomUUID(), member: randomUUID() }
const colleague = { user: randomUUID(), member: randomUUID() }

function viewer(permissions: string[], scopes: RequestContext['scopes'] = [{ type: 'self' }]) {
  return {
    tenantId,
    userId: me.user,
    membership: { id: me.member, displayName: 'Me' },
    personId: null,
    isSuperAdmin: false,
    permissions: new Set(permissions),
    scopes,
    timezone: 'UTC',
    db: (run) => withTenant(app.db, tenantId, run),
  } as RequestContext
}

beforeAll(async () => {
  const db = admin.db
  await db.insert(tenants).values({ id: tenantId, slug: tenantId, name: 'Feed' })
  await db
    .insert(orgUnits)
    .values({ id: siteId, tenantId, level: 'site', name: 'North yard', code: 'N' })
  for (const p of [me, colleague]) {
    await db.insert(users).values({ id: p.user, name: 'Person', email: `${p.user}@example.test` })
    await db
      .insert(tenantUsers)
      .values({ id: p.member, tenantId, userId: p.user, status: 'active' })
  }
  const base = { tenantId, occurredAt: new Date() }
  await db.insert(hazidAssessments).values([
    { ...base, reference: 'MINE', reportedByTenantUserId: me.member },
    { ...base, reference: 'SITE', reportedByTenantUserId: colleague.member, siteOrgUnitId: siteId },
    { ...base, reference: 'OTHER', reportedByTenantUserId: colleague.member },
  ])
})
afterAll(async () => {
  await admin.db.delete(tenants).where(eq(tenants.id, tenantId))
  for (const p of [me, colleague]) await admin.db.delete(users).where(eq(users.id, p.user))
  await app.sql.end()
  await admin.sql.end()
})

it.each([
  ['self', viewer(['hazid.read.self']), ['MINE']],
  ['no', viewer([]), ['MINE']],
  ['site', viewer(['hazid.read.site'], [{ type: 'sites', siteIds: [siteId] }]), ['MINE', 'SITE']],
  ['all', viewer(['hazid.read.all']), ['MINE', 'OTHER', 'SITE']],
])('shows and counts only the assessments a %s-tier member may read', async (_, ctx, expected) => {
  const page = await getFeed(ctx, { kinds: ['hazard_assessment'] })
  expect(page.events.map((event) => event.title).sort()).toEqual(expected)
  expect((await getFeedSummary(ctx)).byKind.hazard_assessment).toBe(expected.length)
})
