import { randomUUID } from 'node:crypto'
import { eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createClient, type Database } from './client'
import { withTenant } from './rls'
import { tenants } from './schema'

const url = process.env.DATABASE_URL,
  adminUrl = process.env.SUPERADMIN_DATABASE_URL
for (const value of [url, adminUrl]) {
  if (!value || !['localhost', '127.0.0.1'].includes(new URL(value).hostname))
    throw new Error('Global table grant tests require an isolated localhost database')
}
const app = createClient({ url, max: 1 }),
  admin = createClient({ url: adminUrl, max: 1 })
const tenantId = randomUUID()

beforeAll(async () => {
  await admin.db.insert(tenants).values({ id: tenantId, slug: tenantId, name: 'Global grants' })
})
afterAll(async () => {
  try {
    await admin.db.delete(tenants).where(eq(tenants.id, tenantId))
  } finally {
    await app.sql.end()
    await admin.sql.end()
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

  it('still lets the application update its own tenant', async () => {
    expect(
      await inTenant((tx) =>
        tx
          .update(tenants)
          .set({ name: 'Renamed' })
          .where(eq(tenants.id, tenantId))
          .returning({ name: tenants.name }),
      ),
    ).toEqual([{ name: 'Renamed' }])
  })
})
