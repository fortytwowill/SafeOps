import { randomUUID } from 'node:crypto'
import { and, asc, eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createClient, extractRows, type Database } from './client'
import { withTenant } from './rls'
import { sessions, tenants, tenantUsers, users } from './schema'

const url = process.env.DATABASE_URL,
  adminUrl = process.env.SUPERADMIN_DATABASE_URL,
  authUrl = process.env.AUTH_DATABASE_URL
for (const value of [url, adminUrl, authUrl]) {
  if (!value || !['localhost', '127.0.0.1'].includes(new URL(value).hostname))
    throw new Error('Global table grant tests require an isolated localhost database')
}
const app = createClient({ url, max: 1 }),
  admin = createClient({ url: adminUrl, max: 1 }),
  auth = createClient({ url: authUrl, max: 1 })
const tenantId = randomUUID()
const otherTenantId = randomUUID()
const userId = randomUUID()

beforeAll(async () => {
  for (const id of [tenantId, otherTenantId])
    await admin.db.insert(tenants).values({ id, slug: id, name: 'Global grants' })
  await admin.db
    .insert(users)
    .values({ id: userId, name: 'Person', email: `${userId}@example.test` })
  await admin.db.insert(tenantUsers).values({ tenantId, userId, status: 'active' })
})
afterAll(async () => {
  try {
    for (const id of [tenantId, otherTenantId])
      await admin.db.delete(tenants).where(eq(tenants.id, id))
    await admin.db.delete(users).where(eq(users.id, userId))
  } finally {
    await app.sql.end()
    await admin.sql.end()
    await auth.sql.end()
  }
})
const inTenant = <T>(run: (tx: Database) => Promise<T>) => withTenant(app.db, tenantId, run)
const denied = { cause: { code: '42501' } }

describe('global table privileges', () => {
  it('does not let the application write platform settings', async () => {
    // Privileges are checked before rows are matched, so `where false` changes nothing.
    for (const statement of [
      sql`insert into platform_settings select * from platform_settings where false`,
      sql`update platform_settings set email = email where false`,
      sql`delete from platform_settings where false`,
    ]) {
      await expect(inTenant((tx) => tx.execute(statement))).rejects.toMatchObject(denied)
    }
  })

  it('does not let the application create or remove tenants', async () => {
    const id = randomUUID()
    await expect(
      inTenant((tx) => tx.insert(tenants).values({ id, slug: id, name: 'Forged' })),
    ).rejects.toMatchObject(denied)
    await expect(
      inTenant((tx) => tx.delete(tenants).where(eq(tenants.id, tenantId))),
    ).rejects.toMatchObject(denied)
  })

  it('lets a tenant update only its own settings', async () => {
    const rename = (id: string) =>
      inTenant((tx) =>
        tx
          .update(tenants)
          .set({ settings: {}, updatedAt: new Date() })
          .where(eq(tenants.id, id))
          .returning({ id: tenants.id }),
      )
    expect(await rename(tenantId)).toEqual([{ id: tenantId }])
    expect(await rename(otherTenantId)).toEqual([])
    for (const values of [
      { name: 'Renamed' },
      { slug: randomUUID() },
      { status: 'archived' },
    ] as const)
      await expect(
        inTenant((tx) => tx.update(tenants).set(values).where(eq(tenants.id, tenantId))),
      ).rejects.toMatchObject(denied)
  })

  it('lets the application invite an account but not promote or change one', async () => {
    const id = randomUUID()
    const account = { id, name: 'Invitee', email: `${id}@example.test` }
    await expect(
      inTenant((tx) => tx.insert(users).values({ ...account, isSuperAdmin: true })),
    ).rejects.toMatchObject(denied)
    await inTenant((tx) => tx.insert(users).values(account).returning({ id: users.id }))
    await expect(
      inTenant((tx) => tx.update(users).set({ isSuperAdmin: true }).where(eq(users.id, id))),
    ).rejects.toMatchObject(denied)
    await expect(inTenant((tx) => tx.delete(users).where(eq(users.id, id)))).rejects.toMatchObject(
      denied,
    )
    await admin.db.delete(users).where(eq(users.id, id))
  })

  it('keeps sessions, credentials and tokens for the auth login', async () => {
    for (const table of ['session', 'account', 'verification']) {
      const read = sql`select 1 from ${sql.identifier(table)} limit 1`
      await expect(inTenant((tx) => tx.execute(read))).rejects.toMatchObject(denied)
      await expect(auth.db.execute(read)).resolves.toBeDefined()
    }
    await expect(
      inTenant((tx) => tx.delete(sessions).where(eq(sessions.userId, userId))),
    ).rejects.toMatchObject(denied)
    expect(await auth.db.select({ id: users.id }).from(users).where(eq(users.id, userId))).toEqual([
      { id: userId },
    ])
  })

  it('locks a membership and its own tenant, but never the global account row', async () => {
    const locked = (of?: [typeof tenantUsers, typeof tenants]) =>
      inTenant((tx) =>
        tx
          .select({ userId: users.id })
          .from(tenantUsers)
          .innerJoin(users, eq(users.id, tenantUsers.userId))
          .innerJoin(tenants, eq(tenants.id, tenantUsers.tenantId))
          .where(eq(tenantUsers.userId, userId))
          .for('update', { of }),
      )
    expect(await locked([tenantUsers, tenants])).toEqual([{ userId }])
    await expect(locked()).rejects.toMatchObject(denied)
  })
  it('lets the auth login read the language of a membership and nothing more', async () => {
    // What membershipLocale in packages/auth selects, with no tenant context.
    const locale = await auth.db
      .select({
        localeOverride: tenantUsers.localeOverride,
        defaultLanguage: tenants.defaultLanguage,
        enabledLanguages: tenants.enabledLanguages,
      })
      .from(tenantUsers)
      .innerJoin(tenants, eq(tenants.id, tenantUsers.tenantId))
      .where(and(eq(tenantUsers.userId, userId), eq(tenantUsers.status, 'active')))
      .orderBy(asc(tenantUsers.createdAt))
    expect(locale).toMatchObject([{ defaultLanguage: 'en' }])
    for (const statement of [
      sql`select kiosk_pin from tenants limit 1`,
      sql`select display_name from tenant_users limit 1`,
      sql`select * from tenant_users limit 1`,
      sql`update tenant_users set status = status where false`,
    ]) {
      await expect(auth.db.execute(statement)).rejects.toMatchObject(denied)
    }
  })

  it('caps how long a request statement may run', async () => {
    // Set on the roles by provision.sql (and the CI workflow).
    for (const client of [app, auth]) {
      expect(extractRows(await client.db.execute(sql`show statement_timeout`))).toEqual([
        { statement_timeout: '2min' },
      ])
    }
  })
})
