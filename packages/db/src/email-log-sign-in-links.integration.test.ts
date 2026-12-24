import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { inArray, sql } from 'drizzle-orm'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { createClient } from './client'
import { emailLog, tenants } from './schema'

const migrationUrl = process.env.MIGRATION_DATABASE_URL,
  adminUrl = process.env.SUPERADMIN_DATABASE_URL,
  owner = process.env.DATABASE_OWNER_ROLE
for (const value of [migrationUrl, adminUrl]) {
  if (!value || !['localhost', '127.0.0.1'].includes(new URL(value).hostname))
    throw new Error('Email log migration tests require an isolated localhost database')
}
if (!owner) throw new Error('DATABASE_OWNER_ROLE is required')
const migrator = createClient({ url: migrationUrl, max: 1 }),
  admin = createClient({ url: adminUrl, max: 1 })
const tenantId = randomUUID()
const link = 'https://app.example/api/auth/magic-link/verify?token=x'

const row = (values: Partial<typeof emailLog.$inferInsert>) => ({
  id: randomUUID(),
  tenantId,
  fromAddr: 'noreply@example.test',
  subject: 'Subject',
  htmlSize: 10,
  textSize: 5,
  htmlBody: '<p>Hi</p>',
  textBody: 'Hi',
  categoryKey: 'incident',
  updatedAt: new Date('2026-01-05T12:00:00Z'),
  ...values,
})
const cleared = [
  row({ categoryKey: 'auth' }),
  row({ tenantId: null, categoryKey: 'auth' }),
  row({ htmlBody: `<a href="${link}">Sign in</a>` }),
  row({ tenantId: null, categoryKey: null, htmlBody: null, textBody: link }),
]
const kept = [
  row({}),
  row({ tenantId: null, categoryKey: null }),
  row({ categoryKey: null, htmlBody: null, textBody: null }),
]
const ids = [...cleared, ...kept].map(({ id }) => id)
const rows = async () =>
  new Map(
    (await admin.db.select().from(emailLog).where(inArray(emailLog.id, ids))).map((found) => [
      found.id,
      found,
    ]),
  )

/** The same role and row security as `migrate.ts`. */
async function runMigration() {
  const statements = readFileSync(
    new URL('../drizzle/0109_clear_logged_sign_in_links.sql', import.meta.url),
    'utf8',
  ).split('--> statement-breakpoint')
  await migrator.db.transaction(async (tx) => {
    await tx.execute(sql`set local role ${sql.identifier(owner!)}`)
    for (const statement of statements) await tx.execute(sql.raw(statement))
  })
}

beforeAll(async () => {
  await admin.db.insert(tenants).values({ id: tenantId, slug: tenantId, name: 'Email log' })
  await admin.db.insert(emailLog).values([...cleared, ...kept])
})
afterAll(async () => {
  try {
    await admin.db.delete(emailLog).where(inArray(emailLog.id, ids))
    await admin.db.delete(tenants).where(sql`${tenants.id} = ${tenantId}`)
  } finally {
    await migrator.sql.end()
    await admin.sql.end()
  }
})

it('clears only the content of logged sign-in emails, with and without a tenant', async () => {
  const before = await rows()
  await runMigration()
  const after = await rows()
  for (const { id } of cleared)
    expect(after.get(id)).toEqual({ ...before.get(id)!, htmlBody: null, textBody: null })
  for (const { id } of kept) expect(after.get(id)).toEqual(before.get(id))

  await runMigration()
  expect(await rows()).toEqual(after)
  const [table] = await admin.db.execute<{ forced: boolean }>(
    sql`select relforcerowsecurity as forced from pg_class where oid = 'public.email_log'::regclass`,
  )
  expect(table?.forced).toBe(true)
})
