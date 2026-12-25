import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { eq } from 'drizzle-orm'
import { createClient, createSuperClient, withTenant } from '@beaconhs/db'
import { orgUnits, syncConnections, tenants } from '@beaconhs/db/schema'
import { runSync } from './orchestrator'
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

      assert.match((await sync('A', 'A')).message ?? '', /parent left unchanged/)
      assert.match((await sync('A', 'C')).message ?? '', /parent left unchanged/)
      assert.deepEqual(await parents(), { A: null, B: 'A', C: 'B' })
      assert.equal(warnings.length, 0, 'upsertRecord leaves reporting to the run')

      // An ordinary move still applies.
      await sync('C', 'A')
      assert.deepEqual(await parents(), { A: null, B: 'A', C: 'A' })

      // A refused move is not remembered as synced: the same row applies once it can.
      await sync('A', 'B')
      await sync('B')
      assert.deepEqual(await parents(), { A: null, B: 'A', C: 'A' })
      // B has no parent in the source and keeps A, so free it by hand, then replay A.
      await withTenant(app.db, tenantId, (tx) =>
        tx.update(orgUnits).set({ parentId: null }).where(eq(orgUnits.code, 'B')),
      )
      assert.equal((await sync('A', 'B')).action, 'updated')
      assert.deepEqual(await parents(), { A: 'B', B: null, C: 'A' })
    } finally {
      await admin.db.delete(tenants).where(eq(tenants.id, tenantId))
      await Promise.all([app.sql.end(), admin.sql.end()])
    }
  },
)

test(
  'a run that swaps two levels converges even when the refused row comes first',
  { skip: process.env.BEACON_TELEMETRY_DB_TEST !== '1' },
  async () => {
    const app = createClient({ max: 2 })
    const admin = createSuperClient({ max: 1 })
    const tenantId = randomUUID()
    const connectionId = randomUUID()
    const run = async (rows: string) => {
      await withTenant(app.db, tenantId, (tx) =>
        tx
          .update(syncConnections)
          .set({ config: { entity: 'org_unit', csv: `code,name,parent\n${rows}` } })
          .where(eq(syncConnections.id, connectionId)),
      )
      const result = await runSync({ db: app.db, tenantId, connectionId, trigger: 'manual' })
      assert.equal(result.status, 'success', result.error ?? '')
      const units = await withTenant(app.db, tenantId, (tx) =>
        tx.select().from(orgUnits).where(eq(orgUnits.tenantId, tenantId)),
      )
      const code = new Map(units.map((u) => [u.id, u.code]))
      return Object.fromEntries(units.map((u) => [u.code, code.get(u.parentId!) ?? null]))
    }
    try {
      await admin.db
        .insert(tenants)
        .values({ id: tenantId, slug: 'swap-test-' + tenantId, name: 'Swap' })
      await withTenant(app.db, tenantId, (tx) =>
        tx
          .insert(syncConnections)
          .values({ id: connectionId, tenantId, connectorKey: 'csv', name: 'Swap' }),
      )
      assert.deepEqual(await run('R,R,\nA,A,R\nB,B,A'), { R: null, A: 'R', B: 'A' })
      assert.deepEqual(await run('R,R,\nA,A,B\nB,B,R'), { R: null, B: 'R', A: 'B' })
    } finally {
      await admin.db.delete(tenants).where(eq(tenants.id, tenantId))
      await Promise.all([app.sql.end(), admin.sql.end()])
    }
  },
)
