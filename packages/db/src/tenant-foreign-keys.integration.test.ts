import { randomUUID } from 'node:crypto'
import { eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createClient, extractRows } from './client'
import { journalEntries, journalEntryTags, people, tenants } from './schema'

const adminUrl = process.env.SUPERADMIN_DATABASE_URL
if (!adminUrl || !['localhost', '127.0.0.1'].includes(new URL(adminUrl).hostname))
  throw new Error('Tenant foreign key tests require an isolated localhost database')
// The bypass role: only the constraints themselves can refuse these rows.
const admin = createClient({ url: adminUrl, max: 1 })
const own = randomUUID(),
  other = randomUUID(),
  personId = randomUUID(),
  entryId = randomUUID()

beforeAll(async () => {
  for (const id of [own, other])
    await admin.db.insert(tenants).values({ id, slug: id, name: 'Tenant keys' })
  await admin.db
    .insert(people)
    .values({ id: personId, tenantId: other, firstName: 'Other', lastName: 'Person' })
  await admin.db
    .insert(journalEntries)
    .values({ id: entryId, tenantId: own, reference: 'JE-1', entryDate: '2026-01-01' })
})
afterAll(async () => {
  try {
    for (const id of [own, other]) await admin.db.delete(tenants).where(eq(tenants.id, id))
  } finally {
    await admin.sql.end()
  }
})
const refused = { cause: { code: '23503' } }

describe('tenant-qualified foreign keys', () => {
  it('refuses a row that points at another tenant', async () => {
    await expect(
      admin.db.update(journalEntries).set({ personId }).where(eq(journalEntries.id, entryId)),
    ).rejects.toMatchObject(refused)
    await expect(
      admin.db.insert(journalEntryTags).values({ tenantId: other, entryId, tag: 'x' }),
    ).rejects.toMatchObject(refused)
  })

  it('backs every key between tenant tables with one that includes tenant_id', async () => {
    // A few redundant single-column keys remain beside their composite twin.
    const rows = extractRows(
      await admin.db.execute(sql`
        with keys as (
          select c.conname, c.conrelid, c.confrelid, c.conkey, c.convalidated,
                 child.attnum = any(c.conkey) as qualified
          from pg_constraint c
          join pg_attribute child on child.attrelid = c.conrelid and child.attname = 'tenant_id'
          join pg_attribute parent on parent.attrelid = c.confrelid and parent.attname = 'tenant_id'
          where c.contype = 'f'
        )
        select conname from keys k
        where not convalidated or (not qualified and not exists (
          select 1 from keys t
          where t.qualified and t.convalidated and t.conrelid = k.conrelid
            and t.confrelid = k.confrelid and t.conkey @> k.conkey
        ))
      `),
    )
    expect(rows).toEqual([])
  })
})
