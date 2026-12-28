import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import type { RequestContext } from '@beaconhs/tenant'
const auth = vi.hoisted(() => ({ context: null as RequestContext | null }))
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/auth', () => ({ requireRequestContext: async () => auth.context }))
vi.mock('@/lib/audit', () => ({ recordAudit: vi.fn(), recordAuditInTransaction: vi.fn() }))
vi.mock('@/lib/flows/execute-flow-plan', () => ({
  executeFlowPlan: async () => ({ ran: ['step'], failed: [] }),
}))
import { eq } from 'drizzle-orm'
import { createClient, withTenant } from '@beaconhs/db'
import {
  equipmentItems,
  formAutomations,
  people,
  tenants,
  tenantUsers,
  truckLogEntries,
  users,
} from '@beaconhs/db/schema'
import { runVehicleLogAction } from './_flow-actions'

const url = process.env.DATABASE_URL,
  adminUrl = process.env.SUPERADMIN_DATABASE_URL
for (const value of [url, adminUrl]) {
  if (!value || !['localhost', '127.0.0.1'].includes(new URL(value).hostname))
    throw new Error('Vehicle log flow tests require an isolated localhost database')
}
const app = createClient({ url, max: 2 }),
  admin = createClient({ url: adminUrl, max: 2 })
const tenantId = randomUUID(),
  userId = randomUUID(),
  memberId = randomUUID()
const itemId = randomUUID(),
  driverId = randomUUID(),
  entryId = randomUUID(),
  openFlow = randomUUID(),
  authoredFlow = randomUUID()

function signIn(...permissions: string[]) {
  auth.context = {
    tenantId,
    userId,
    membership: { id: memberId, displayName: 'Member' },
    personId: null,
    isSuperAdmin: false,
    permissions: new Set(permissions),
    scopes: [],
    timezone: 'UTC',
    locale: 'en',
    db: (run: Parameters<RequestContext['db']>[0]) => withTenant(app.db, tenantId, run),
  } as unknown as RequestContext
}

beforeAll(async () => {
  await admin.db.insert(tenants).values({ id: tenantId, slug: tenantId, name: 'Vehicle log flow' })
  await admin.db.insert(users).values({ id: userId, name: 'M', email: `${userId}@example.test` })
  await admin.db.insert(tenantUsers).values({ id: memberId, tenantId, userId })
  await admin.db.insert(equipmentItems).values({
    id: itemId,
    tenantId,
    name: 'Private lift',
    assetTag: 'A1',
    qrToken: itemId,
  })
  await admin.db.insert(people).values({ id: driverId, tenantId, firstName: 'A', lastName: 'B' })
  await admin.db.insert(truckLogEntries).values({
    id: entryId,
    tenantId,
    equipmentItemId: itemId,
    entryDate: '2026-01-05',
    driverPersonId: driverId,
  })
  const at = { x: 0, y: 0 }
  await admin.db.insert(formAutomations).values(
    [openFlow, authoredFlow].map((id) => ({
      id,
      tenantId,
      subjectType: 'module' as const,
      subjectKey: 'vehicle-log',
      name: id,
      enabled: true,
      graph: {
        schemaVersion: 1,
        nodes: [
          {
            id: 'button',
            position: at,
            data: {
              kind: 'trigger',
              trigger: {
                trigger: 'manual',
                buttonId: 'b',
                label: 'Send',
                ...(id === authoredFlow ? { requirePermission: 'equipment.read.all' } : {}),
              },
            },
          },
          {
            id: 'step',
            position: at,
            data: { kind: 'action', action: { type: 'lock_record', id: 'step' } },
          },
        ],
        edges: [{ id: 'e', source: 'button', target: 'step' }],
      } as never,
    })),
  )
})
afterAll(async () => {
  try {
    await admin.db.delete(tenants).where(eq(tenants.id, tenantId))
    await admin.db.delete(users).where(eq(users.id, userId))
  } finally {
    await app.sql.end()
    await admin.sql.end()
  }
})

it('runs a vehicle log action only for someone who may edit the log', async () => {
  const run = async (flowId: string) =>
    (await runVehicleLogAction({ entryId, flowId, buttonId: 'b' })).ok
  signIn('equipment.read.all')
  expect(await run(openFlow)).toBe(false)
  expect(await run(authoredFlow)).toBe(true)

  signIn('equipment.read.all', 'equipment.manage')
  expect(await run(openFlow)).toBe(true)

  signIn('equipment.read.all', 'equipment.vehicle-log.update.own')
  expect(await run(openFlow)).toBe(false)
  auth.context = { ...auth.context!, personId: driverId }
  expect(await run(openFlow)).toBe(true)
})
