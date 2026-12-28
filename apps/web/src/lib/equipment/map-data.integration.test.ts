import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
vi.mock('server-only', () => ({}))
import { eq } from 'drizzle-orm'
import { createClient, withTenant } from '@beaconhs/db'
import {
  equipmentItems,
  equipmentTelemetryAssets,
  syncConnections,
  tenants,
} from '@beaconhs/db/schema'
import type { RequestContext } from '@beaconhs/tenant'
import { equipmentMapPoints, loadEquipmentMap } from './map-data'

const url = process.env.DATABASE_URL,
  adminUrl = process.env.SUPERADMIN_DATABASE_URL
for (const value of [url, adminUrl]) {
  if (!value || !['localhost', '127.0.0.1'].includes(new URL(value).hostname))
    throw new Error('Equipment map tests require an isolated localhost database')
}
const app = createClient({ url, max: 1 }),
  admin = createClient({ url: adminUrl, max: 1 })
const tenantId = randomUUID()
const ctx = {
  tenantId,
  userId: randomUUID(),
  membership: null,
  personId: null,
  isSuperAdmin: false,
  permissions: new Set(['equipment.read.all']),
  scopes: [],
  timezone: 'UTC',
  locale: 'en',
  db: (run: Parameters<RequestContext['db']>[0]) => withTenant(app.db, tenantId, run),
} as unknown as RequestContext

const linked = new Date('2026-06-02T12:00:00Z')
const page = { page: 1, perPage: 20 }

beforeAll(async () => {
  await admin.db.insert(tenants).values({ id: tenantId, slug: tenantId, name: 'Map' })
  const [connection] = await admin.db
    .insert(syncConnections)
    .values({ tenantId, name: 'GPS', connectorKey: 'geotab' })
    .returning()
  for (const [assetTag, observedAt, address] of [
    ['OLD', new Date(linked.getTime() - 1), '1 Private Lane'],
    ['NEW', linked, '2 Yard Road'],
  ] as const) {
    const [item] = await admin.db
      .insert(equipmentItems)
      .values({ tenantId, assetTag, qrToken: randomUUID(), name: 'Truck' })
      .returning()
    await admin.db.insert(equipmentTelemetryAssets).values({
      tenantId,
      connectionId: connection!.id,
      externalId: assetTag,
      name: 'Tracker',
      itemId: item!.id,
      boundAt: linked,
      gpsValid: true,
      latitude: 45,
      longitude: -75,
      speedKph: 30,
      locationObservedAt: observedAt,
      address,
    })
  }
})
afterAll(async () => {
  await admin.db.delete(tenants).where(eq(tenants.id, tenantId))
  await app.sql.end()
  await admin.sql.end()
})

it('hides a position the tracker recorded before it was linked to the equipment', async () => {
  const data = await loadEquipmentMap(ctx, page)
  expect(data.total).toBe(2)
  expect(equipmentMapPoints(data, ctx).map((point) => point.address)).toEqual(['2 Yard Road'])
  const old = data.rows.find((row) => row.item.assetTag === 'OLD')!
  expect(old.asset).toMatchObject({ latitude: null, longitude: null, address: null })
})

it('does not find or filter equipment by such a position', async () => {
  expect((await loadEquipmentMap(ctx, { ...page, q: 'Private Lane' })).total).toBe(0)
  expect((await loadEquipmentMap(ctx, page, { motion: 'moving' })).total).toBe(1)
})
