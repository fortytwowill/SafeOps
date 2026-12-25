import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createClient, extractRows } from './client'
import { journalEntries, journalEntryTags, people, tenants } from './schema'

const adminUrl = process.env.SUPERADMIN_DATABASE_URL,
  migrationUrl = process.env.MIGRATION_DATABASE_URL,
  owner = process.env.DATABASE_OWNER_ROLE
for (const value of [adminUrl, migrationUrl]) {
  if (!value || !['localhost', '127.0.0.1'].includes(new URL(value).hostname))
    throw new Error('Tenant foreign key tests require an isolated localhost database')
}
if (!owner) throw new Error('DATABASE_OWNER_ROLE is required')
// The bypass role: only the constraints themselves can refuse these rows.
const admin = createClient({ url: adminUrl, max: 1 }),
  migrator = createClient({ url: migrationUrl, max: 1 })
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
    await migrator.sql.end()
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

const statements = readFileSync(
  new URL('../drizzle/0112_tenant_qualified_foreign_keys.sql', import.meta.url),
  'utf8',
).split('--> statement-breakpoint')
const ROLLBACK = new Error('rolled back')

/**
 * Runs migration 0112 the way an upgrade does, against copies of its tables in a
 * scratch schema: the old single-column keys, FORCE row security and the owner
 * role. Everything is rolled back, and no live table is locked.
 */
async function upgrade(crossTenantRow: boolean) {
  const keys = statements.flatMap((statement, index) => {
    const added = statement.match(
      /ALTER TABLE "(\w+)" ADD CONSTRAINT "\w+" FOREIGN KEY \("tenant_id", "(\w+)"\)\s+REFERENCES "(\w+)"/,
    )
    if (!added) return []
    const old = statements[index + 2]!.match(/DROP CONSTRAINT "(\w+)"/)!
    return [{ child: added[1]!, column: added[2]!, parent: added[3]!, old: old[1]! }]
  })
  const tables = [...new Set(keys.flatMap((key) => [key.child, key.parent]))]
  let unforced: unknown
  await migrator.db
    .transaction(async (tx) => {
      const run = (statement: string) => tx.execute(sql.raw(statement))
      await run(`set local role "${owner}"`)
      await run('create schema tenant_key_upgrade')
      for (const table of tables) {
        const copy = `tenant_key_upgrade."${table}"`
        await run(
          `create table ${copy} (like public."${table}" including defaults including indexes)`,
        )
        await run(`alter table ${copy} enable row level security`)
        await run(`alter table ${copy} force row level security`)
        await run(
          `create policy tenant_isolation on ${copy} using (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)`,
        )
      }
      await run('set local search_path = tenant_key_upgrade')
      for (const key of keys) {
        await run(
          `alter table "${key.child}" add constraint "${key.old}" foreign key ("${key.column}") references "${key.parent}" (id)`,
        )
      }
      if (crossTenantRow) {
        const parentId = randomUUID()
        await run(`select set_config('app.tenant_id', '${other}', true)`)
        await run(
          `insert into tenant_users (id, tenant_id, user_id) values ('${parentId}', '${other}', 'x')`,
        )
        await run(`select set_config('app.tenant_id', '${own}', true)`)
        await run(
          `insert into journal_tags (tenant_id, name, created_by_tenant_user_id) values ('${own}', 'x', '${parentId}')`,
        )
        await run(`select set_config('app.tenant_id', '', true)`)
      }
      for (const statement of statements) await run(statement)
      unforced = extractRows(
        await run(`
        select relname from pg_class
        where relnamespace = 'tenant_key_upgrade'::regnamespace and relkind = 'r'
          and not relforcerowsecurity
      `),
      )
      throw ROLLBACK
    })
    .catch((error: unknown) => {
      if (error !== ROLLBACK) throw error
    })
  return { keys: keys.length, unforced }
}

describe('upgrading to tenant-qualified foreign keys', () => {
  it('converts every key and leaves row security forced', async () => {
    expect(await upgrade(false)).toEqual({ keys: 21, unforced: [] })
  })

  it('fails on a database that already holds a cross-tenant link', async () => {
    await expect(upgrade(true)).rejects.toMatchObject(refused)
  })
})
