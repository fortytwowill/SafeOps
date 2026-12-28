import { randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { createClient, withTenant } from '@beaconhs/db'
import {
  equipmentItems,
  equipmentTelemetryAssets,
  syncConnections,
  tenants,
} from '@beaconhs/db/schema'
import type { RequestContext } from '@beaconhs/tenant'

const mocks = vi.hoisted(() => ({ context: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/auth', () => ({ requireRequestContext: mocks.context }))
vi.mock('@/i18n/generated', () => ({ GeneratedValue: () => null }))
vi.mock('@/i18n/generated.server', () => ({
  getGeneratedValueTranslations: async () => (value: string) => value,
}))
vi.mock('@/components/equipment-telemetry-map', () => ({ EquipmentTelemetryMap: () => null }))
import { EquipmentTelemetryPanel } from '@/components/equipment-telemetry-panel'
import { equipmentMapPoints, loadEquipmentMap } from './map-data'

for (const url of [process.env.DATABASE_URL, process.env.SUPERADMIN_DATABASE_URL]) {
  if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname))
    throw new Error('Tracker binding tests require an isolated localhost database')
}
const app = createClient({ url: process.env.DATABASE_URL })
const admin = createClient({ url: process.env.SUPERADMIN_DATABASE_URL })
const tenantId = randomUUID()
const itemId = randomUUID()
const trackerId = randomUUID()
const fixAt = new Date('2026-06-01T12:00:00Z')
const ctx = {
  tenantId,
  userId: randomUUID(),
  membership: null,
  isSuperAdmin: false,
  permissions: new Set(['equipment.read.self', 'equipment.read.all', 'admin.integrations.manage']),
  scopes: [],
  timezone: 'UTC',
  locale: 'en',
  db: (run: Parameters<RequestContext['db']>[0]) => withTenant(app.db, tenantId, run),
} as unknown as RequestContext

const bindAt = (boundAt: Date) =>
  admin.db
    .update(equipmentTelemetryAssets)
    .set({ boundAt })
    .where(eq(equipmentTelemetryAssets.id, trackerId))
/** Everything the page hands to the browser for these props. */
async function panel(props: { itemId?: string; trackerId?: string }) {
  let html = ''
  for (const view of ['map', 'details'] as const)
    html += JSON.stringify(
      await EquipmentTelemetryPanel({ ...props, view, basePath: '/x', searchParams: {} }),
    )
  return html
}

beforeAll(async () => {
  mocks.context.mockResolvedValue(ctx)
  const connectionId = randomUUID()
  await admin.db.insert(tenants).values({ id: tenantId, slug: tenantId, name: 'Trackers' })
  await admin.db
    .insert(equipmentItems)
    .values({ id: itemId, tenantId, assetTag: 'A1', name: 'Lift', qrToken: randomUUID() })
  await admin.db.insert(syncConnections).values({
    id: connectionId,
    tenantId,
    connectorKey: 'database',
    name: 'GPS',
    status: 'connected',
  })
  await admin.db.insert(equipmentTelemetryAssets).values({
    id: trackerId,
    tenantId,
    connectionId,
    externalId: 'T1',
    name: 'Tracker',
    itemId,
    boundAt: fixAt,
    gpsValid: true,
    latitude: 43.654321,
    longitude: -79.387654,
    address: 'Old yard',
    speedKph: 42,
    engineOn: true,
    locationObservedAt: fixAt,
    lastReportedAt: fixAt,
  })
})
afterAll(async () => {
  await admin.db.delete(tenants).where(eq(tenants.id, tenantId))
  await Promise.all([app.sql.end(), admin.sql.end()])
})

it('shows an item no position from before its tracker was linked', async () => {
  const old = /43\.654321|Old yard|42\.0 km/
  const map = async () =>
    equipmentMapPoints(await loadEquipmentMap(ctx, { page: 1, perPage: 10 }), ctx)
  expect(await panel({ itemId })).toMatch(old)
  expect(await map()).toHaveLength(1)

  await bindAt(new Date(fixAt.getTime() + 60_000))
  expect(await panel({ itemId })).not.toMatch(old)
  expect(await map()).toHaveLength(0)
  // Whoever manages the integration still sees what the tracker sent.
  expect(await panel({ trackerId })).toMatch(old)
})
