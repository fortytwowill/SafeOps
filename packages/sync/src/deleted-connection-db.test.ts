import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
// @ts-expect-error This package compiles without Bun's types; `bun test` provides the module.
import { mock } from 'bun:test'
import { eq } from 'drizzle-orm'
import { createClient, createSuperClient, withTenant } from '@beaconhs/db'
import { equipmentItems, syncConnections, syncCrosswalk, tenants } from '@beaconhs/db/schema'
import type { Connector } from './types'

let pull: Connector['pull']
const registry = await import('./registry')
const getConnector = registry.getConnector
mock.module('./registry', () => ({
  ...registry,
  getConnector: (key: string) =>
    key === 'deleted-test' ? ({ key, pull: (ctx) => pull(ctx) } as Connector) : getConnector(key),
}))
const { runSync } = await import('./orchestrator')

test(
  'a run stops writing once its connection is deleted',
  { skip: process.env.BEACON_TELEMETRY_DB_TEST !== '1' },
  async () => {
    const app = createClient({ max: 2 })
    const admin = createSuperClient({ max: 1 })
    const tenantId = randomUUID()
    const connectionId = randomUUID()
    try {
      await admin.db.insert(tenants).values({ id: tenantId, slug: tenantId, name: 'Deleted' })
      await admin.db
        .insert(syncConnections)
        .values({ id: connectionId, tenantId, connectorKey: 'deleted-test', name: 'Deleted' })
      pull = async () => {
        await admin.db
          .update(syncConnections)
          .set({ deletedAt: new Date() })
          .where(eq(syncConnections.id, connectionId))
        return [{ entity: 'equipment', externalId: 'T1', data: { assetTag: 'T1', name: 'Lift' } }]
      }
      const result = await runSync({ db: app.db, tenantId, connectionId, trigger: 'manual' })
      const written = await withTenant(app.db, tenantId, async (tx) => [
        ...(await tx.select({ id: equipmentItems.id }).from(equipmentItems)),
        ...(await tx.select({ id: syncCrosswalk.id }).from(syncCrosswalk)),
      ])
      assert.deepEqual(written, [])
      assert.equal(result.status, 'error')
      assert.match(result.error ?? '', /deleted during this run/)
    } finally {
      await admin.db.delete(tenants).where(eq(tenants.id, tenantId))
      await Promise.all([app.sql.end(), admin.sql.end()])
    }
  },
)
