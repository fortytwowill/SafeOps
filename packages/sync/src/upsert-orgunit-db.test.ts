import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { eq } from 'drizzle-orm'
import { createClient, createSuperClient, withTenant } from '@beaconhs/db'
import { orgUnits, syncConnections, tenants } from '@beaconhs/db/schema'
import { loadLookups, upsertRecord } from './upsert'

test(
  'sync never stores a location as its own ancestor',
  { skip: process.env.BEACON_TELEMETRY_DB_TEST !== '1' },
  async () => {
    const app = createClient({ max: 2 })
    const admin = createSuperClient({ max: 1 })
    const tenantId = randomUUID()
    const connectionId = randomUUID()
    const warnings: string[] = []
    const sync = (code: string, parentCode?: string) =>
      withTenant(app.db, tenantId, async (tx) =>
        upsertRecord(
          tx,
          {
            tenantId,
            connectionId,
            sourceSystem: 'csv',
            lookups: await loadLookups(tx),
            log: (level, message) => {
              if (level === 'warn') warnings.push(message)
            },
          },
          {
            entity: 'org_unit',
            externalId: code,
            data: { name: code, code, parentCode, level: 'customer' },
          },
        ),
      )
    const parents = async () => {
      const rows = await withTenant(app.db, tenantId, (tx) =>
        tx.select().from(orgUnits).where(eq(orgUnits.tenantId, tenantId)),
      )
      const code = new Map(rows.map((r) => [r.id, r.code]))
      return Object.fromEntries(rows.map((r) => [r.code, code.get(r.parentId!) ?? null]))
    }
    try {
      await admin.db
        .insert(tenants)
        .values({ id: tenantId, slug: 'cycle-test-' + tenantId, name: 'Cycle' })
      await withTenant(app.db, tenantId, (tx) =>
        tx
          .insert(syncConnections)
          .values({ id: connectionId, tenantId, connectorKey: 'csv', name: 'Cycle' }),
      )
      await sync('A')
      await sync('B', 'A')
      await sync('C', 'B')

      await sync('A', 'A')
      await sync('A', 'C')
      assert.deepEqual(await parents(), { A: null, B: 'A', C: 'B' })
      assert.equal(warnings.length, 2)

      // An ordinary move still applies.
      await sync('C', 'A')
      assert.deepEqual(await parents(), { A: null, B: 'A', C: 'A' })
    } finally {
      await admin.db.delete(tenants).where(eq(tenants.id, tenantId))
      await Promise.all([app.sql.end(), admin.sql.end()])
    }
  },
)
