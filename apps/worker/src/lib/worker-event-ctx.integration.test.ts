import { randomUUID } from 'node:crypto'
import { inArray } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { Database } from '@beaconhs/db'
type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0]
const state = vi.hoisted(() => ({ pools: [] as Array<{ end: () => Promise<void> }> }))
vi.mock('@beaconhs/db', async (load) => {
  const actual = await load<typeof import('@beaconhs/db')>()
  for (const value of [process.env.DATABASE_URL, process.env.SUPERADMIN_DATABASE_URL])
    if (!value || !['localhost', '127.0.0.1', '::1', '[::1]'].includes(new URL(value).hostname))
      throw new Error('Worker context tests require an isolated localhost database')
  const app = actual.createClient({ url: process.env.DATABASE_URL!, max: 2 })
  const admin = actual.createClient({ url: process.env.SUPERADMIN_DATABASE_URL!, max: 2 })
  state.pools.push(app.sql, admin.sql)
  return {
    ...actual,
    db: app.db,
    withSuperAdmin: async <T>(_db: Database, run: (tx: Transaction) => Promise<T>) =>
      admin.db.transaction((tx) => run(tx)),
  }
})
import { db, withSuperAdmin } from '@beaconhs/db'
import { auditLog, tenants } from '@beaconhs/db/schema'
import { workerEventCtx } from '@beaconhs/events'

const tenantA = randomUUID(),
  tenantB = randomUUID()

beforeAll(async () => {
  await withSuperAdmin(db, async (tx) => {
    for (const id of [tenantA, tenantB]) {
      await tx.insert(tenants).values({ id, slug: id, name: 'Worker scope proof' })
      await tx
        .insert(auditLog)
        .values({ tenantId: id, entityType: 'incident', action: 'update', summary: 'Proof' })
    }
  })
})
afterAll(async () => {
  try {
    await withSuperAdmin(db, (tx) =>
      tx.delete(tenants).where(inArray(tenants.id, [tenantA, tenantB])),
    )
  } finally {
    await Promise.all(state.pools.map((pool) => pool.end()))
  }
})

describe('worker event context', () => {
  it('reads only the rows of its own tenant', async () => {
    const rows = await workerEventCtx(tenantA).db((tx) =>
      tx.select({ tenantId: auditLog.tenantId }).from(auditLog),
    )
    expect(rows).toEqual([{ tenantId: tenantA }])
  })
})
