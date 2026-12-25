import { randomUUID } from 'node:crypto'
import { eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
vi.mock('server-only', () => ({}))
import { createClient, extractRows, withTenant } from '@beaconhs/db'
import {
  people,
  tenants,
  trainingSkillAssignments,
  trainingSkillAuthorities,
  trainingSkillTypes,
} from '@beaconhs/db/schema'
import VerifyPersonPage from '@/app/verify/person/[token]/page'

const url = process.env.DATABASE_URL,
  adminUrl = process.env.SUPERADMIN_DATABASE_URL
for (const value of [url, adminUrl]) {
  if (!value || !['localhost', '127.0.0.1'].includes(new URL(value).hostname))
    throw new Error('Report view tests require an isolated localhost database')
}
const app = createClient({ url, max: 1 }),
  admin = createClient({ url: adminUrl, max: 2 })
const tenantId = randomUUID(),
  personId = randomUUID(),
  authorityId = randomUUID(),
  typeId = randomUUID()
const badgeToken = randomUUID().replaceAll('-', '')

beforeAll(async () => {
  await admin.db.insert(tenants).values({ id: tenantId, slug: tenantId, name: 'Views' })
  await admin.db
    .insert(people)
    .values({ id: personId, tenantId, firstName: 'Skilled', lastName: 'Person', badgeToken })
  await admin.db
    .insert(trainingSkillAuthorities)
    .values({ id: authorityId, tenantId, name: 'Authority' })
  await admin.db
    .insert(trainingSkillTypes)
    .values({ id: typeId, tenantId, authorityId, name: 'Forklift ticket' })
  await admin.db.insert(trainingSkillAssignments).values({
    tenantId,
    personId,
    skillTypeId: typeId,
    grantedOn: '2026-01-01',
    status: 'complete',
  })
})
afterAll(async () => {
  try {
    await admin.db.delete(tenants).where(eq(tenants.id, tenantId))
  } finally {
    await app.sql.end()
    await admin.sql.end()
  }
})

describe('report views', () => {
  it('lists skills on the public badge page, which reads a view as the bypass role', async () => {
    const page = await VerifyPersonPage({ params: Promise.resolve({ token: badgeToken }) })
    expect(JSON.stringify(page)).toContain('Forklift ticket')
  })

  it('applies the caller’s row security in every report view', async () => {
    const views = extractRows(
      await admin.db.execute(sql`
        select c.relname, coalesce('security_invoker=true' = any(c.reloptions), false) as invoker
        from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public' and c.relkind = 'v' and c.relname like 'report\\_%'
      `),
    )
    expect(views.length).toBeGreaterThan(0)
    expect(views.filter((view) => !view.invoker)).toEqual([])
    // As the invoker, the application still needs to read every base table.
    for (const view of views) {
      await withTenant(app.db, tenantId, (tx) =>
        tx.execute(sql`select * from ${sql.identifier(String(view.relname))} limit 1`),
      )
    }
  })
})
