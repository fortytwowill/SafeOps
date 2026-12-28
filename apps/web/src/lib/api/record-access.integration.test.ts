import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@beaconhs/jobs/rate-limit', () => ({
  consumeRateLimit: async () => ({ allowed: true, remaining: 1, resetAt: new Date() }),
}))
import { eq } from 'drizzle-orm'
import { createClient, withTenant } from '@beaconhs/db'
import {
  apiKeys,
  correctiveActions,
  equipmentItems,
  incidents,
  inspectionRecords,
  inspectionTypes,
  tenants,
} from '@beaconhs/db/schema'
import type { RequestContext } from '@beaconhs/tenant'
import { DELETE, PATCH } from '@/app/api/v1/[entity]/[id]/route'
import { deleteEntity, patchEntity } from './write'

const url = process.env.DATABASE_URL,
  adminUrl = process.env.SUPERADMIN_DATABASE_URL
for (const value of [url, adminUrl]) {
  if (!value || !['localhost', '127.0.0.1'].includes(new URL(value).hostname))
    throw new Error('API record access tests require an isolated localhost database')
}
const app = createClient({ url, max: 2 }),
  admin = createClient({ url: adminUrl, max: 2 })
const tenantId = randomUUID()
const ids = {
  incidents: randomUUID(),
  corrective_actions: randomUUID(),
  inspections: randomUUID(),
  equipment: randomUUID(),
}

type Entity = keyof typeof ids
type Permissions = (typeof apiKeys.$inferInsert)['permissions']

/** Incidents go through the route, so the key's permissions are checked end to end. */
async function call(method: 'PATCH' | 'DELETE', permissions: Permissions) {
  const token = `bhs_live_${randomBytes(32).toString('base64url')}`
  await admin.db.insert(apiKeys).values({
    tenantId,
    name: 'Test',
    prefix: token.slice(0, 8),
    keyHash: createHash('sha256').update(token).digest('hex'),
    permissions,
  })
  const handler = method === 'PATCH' ? PATCH : DELETE
  const response = await handler(
    new Request(`http://localhost/api/v1/incidents/${ids.incidents}`, {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        'idempotency-key': randomUUID(),
        'content-type': 'application/json',
      },
      body: method === 'PATCH' ? JSON.stringify({ title: 'Changed' }) : undefined,
    }),
    { params: Promise.resolve({ entity: 'incidents', id: ids.incidents }) },
  )
  return response.status
}

/** The other handlers have no matching record route, so they are called with a key's context. */
const apiKey = { id: randomUUID(), name: 'Test' }
const keyContext = (permissions: string[]) =>
  ({
    tenantId,
    userId: `api_key:${apiKey.id}`,
    apiKey,
    membership: null,
    personId: null,
    isSuperAdmin: false,
    permissions: new Set(permissions),
    scopes: [{ type: 'tenant' }],
    timezone: 'UTC',
    db: (run: Parameters<RequestContext['db']>[0]) => withTenant(app.db, tenantId, run),
  }) as unknown as RequestContext

const tables = {
  incidents,
  corrective_actions: correctiveActions,
  inspections: inspectionRecords,
  equipment: equipmentItems,
}
async function row(entity: Entity) {
  const table = tables[entity]
  return (await admin.db.select().from(table).where(eq(table.id, ids[entity])))[0]!
}

beforeAll(async () => {
  await admin.db.insert(tenants).values({ id: tenantId, slug: tenantId, name: 'API access' })
  await admin.db.insert(incidents).values({
    id: ids.incidents,
    tenantId,
    reference: 'INC-1',
    title: 'Test',
    type: 'near_miss',
    severity: 'no_injury',
    occurredAt: new Date(),
  })
  await admin.db
    .insert(correctiveActions)
    .values({ id: ids.corrective_actions, tenantId, reference: 'CA-1', title: 'Test' })
  const typeId = randomUUID()
  await admin.db.insert(inspectionTypes).values({ id: typeId, tenantId, name: 'Site' })
  await admin.db.insert(inspectionRecords).values({
    id: ids.inspections,
    tenantId,
    reference: 'INS-1',
    typeId,
    occurredAt: new Date(),
  })
  await admin.db
    .insert(equipmentItems)
    .values({ id: ids.equipment, tenantId, assetTag: 'A1', name: 'Lift', qrToken: randomUUID() })
})
afterAll(async () => {
  try {
    await admin.db.delete(tenants).where(eq(tenants.id, tenantId))
  } finally {
    await app.sql.end()
    await admin.sql.end()
  }
})

it('refuses to archive an incident with only the edit right', async () => {
  expect(await call('DELETE', ['incidents.read.all', 'incidents.update'])).toBe(403)
  expect((await row('incidents')).deletedAt).toBeNull()
})

it('edits and archives an incident only inside the key read tier', async () => {
  expect(await call('PATCH', ['incidents.update'])).toBe(404)
  expect(await call('DELETE', ['incidents.manage'])).toBe(404)
  expect(await row('incidents')).toMatchObject({ title: 'Test', deletedAt: null })
  expect(await call('PATCH', ['incidents.read.all', 'incidents.update'])).toBe(200)
  expect(await row('incidents')).toMatchObject({ title: 'Changed' })
  expect(await call('DELETE', ['incidents.read.all', 'incidents.manage'])).toBe(200)
  expect((await row('incidents')).deletedAt).toBeInstanceOf(Date)
})

it.each([
  ['corrective_actions', 'ca.read.all', { title: 'Changed' }],
  ['inspections', 'inspections.read.all', { notes: 'Changed' }],
  ['equipment', 'equipment.read.all', { notes: 'Changed' }],
] as const)('edits and archives %s only inside the key read tier', async (entity, read, edit) => {
  const before = await row(entity)
  const id = ids[entity]
  await expect(patchEntity(keyContext([]), entity, id, edit)).rejects.toMatchObject({ status: 404 })
  await expect(deleteEntity(keyContext([]), entity, id)).rejects.toMatchObject({ status: 404 })
  expect(await row(entity)).toEqual(before)
  await patchEntity(keyContext([read]), entity, id, edit)
  expect(await row(entity)).toMatchObject(edit)
  await deleteEntity(keyContext([read]), entity, id)
  expect((await row(entity)).deletedAt).toBeInstanceOf(Date)
})

it('waits for a close in progress and then refuses to edit or archive the incident', async () => {
  const [incident] = await admin.db
    .insert(incidents)
    .values({
      tenantId,
      reference: 'INC-9',
      type: 'injury',
      severity: 'no_injury',
      title: 'Open',
      occurredAt: new Date(),
    })
    .returning()
  const id = incident!.id
  const writes = await admin.db.transaction(async (tx) => {
    await tx.update(incidents).set({ locked: true }).where(eq(incidents.id, id))
    const pending = Promise.allSettled([
      patchEntity(keyContext(['incidents.read.all']), 'incidents', id, { title: 'Changed' }),
      deleteEntity(keyContext(['incidents.read.all']), 'incidents', id),
    ])
    // Commit only once both writes wait for this lock.
    for (let i = 0; i < 100; i++) {
      const [waiting] = await admin.sql`select count(*)::int as n from pg_locks l
        join pg_stat_activity a using (pid) where not l.granted and a.query ilike '%incidents%'`
      if (waiting!.n >= 2) break
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
    return { pending }
  })
  for (const result of await writes.pending) {
    expect(result).toMatchObject({
      status: 'rejected',
      reason: { message: expect.stringContaining('locked') },
    })
  }
  const [after] = await admin.db.select().from(incidents).where(eq(incidents.id, id))
  expect(after).toMatchObject({ title: 'Open', deletedAt: null })
})
