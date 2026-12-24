import { randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createClient, type Database } from './client'
import { withTenant } from './rls'
import { auditLog, tenants } from './schema'

const url = process.env.DATABASE_URL,
  adminUrl = process.env.SUPERADMIN_DATABASE_URL
for (const value of [url, adminUrl]) {
  if (!value || !['localhost', '127.0.0.1'].includes(new URL(value).hostname))
    throw new Error('Audit log grant tests require an isolated localhost database')
}
const app = createClient({ url, max: 1 }),
  admin = createClient({ url: adminUrl, max: 1 })
const tenantId = randomUUID(),
  entryId = randomUUID()

beforeAll(async () => {
  await admin.db.insert(tenants).values({ id: tenantId, slug: tenantId, name: 'Audit grants' })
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

describe('audit log privileges', () => {
  it('lets the application add and read entries', async () => {
    await inTenant((tx) =>
      tx.insert(auditLog).values({
        id: entryId,
        tenantId,
        entityType: 'incident',
        action: 'update',
        summary: 'Updated title',
      }),
    )
    expect(await inTenant((tx) => tx.select({ id: auditLog.id }).from(auditLog))).toEqual([
      { id: entryId },
    ])
  })

  it('does not let the application change or remove entries', async () => {
    await expect(
      inTenant((tx) =>
        tx.update(auditLog).set({ summary: 'Other' }).where(eq(auditLog.id, entryId)),
      ),
    ).rejects.toMatchObject(denied)
    await expect(
      inTenant((tx) => tx.delete(auditLog).where(eq(auditLog.id, entryId))),
    ).rejects.toMatchObject(denied)
  })

  it('lets the maintenance role remove entries past their retention', async () => {
    expect(
      await admin.db
        .delete(auditLog)
        .where(eq(auditLog.id, entryId))
        .returning({ id: auditLog.id }),
    ).toEqual([{ id: entryId }])
  })
})
