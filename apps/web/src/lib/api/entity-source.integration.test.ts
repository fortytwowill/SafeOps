import { randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { createClient, withTenant } from '@beaconhs/db'
import { hazidAssessmentSignatures, hazidAssessments, tenants } from '@beaconhs/db/schema'
import type { RequestContext } from '@beaconhs/tenant'

vi.mock('server-only', () => ({}))
import { PUBLIC_API_ENTITIES, publicApiEntity } from './permissions'
import { getEntityRecord, readEntityRows } from './query'

for (const url of [process.env.DATABASE_URL, process.env.SUPERADMIN_DATABASE_URL]) {
  if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname))
    throw new Error('API entity source tests require an isolated localhost database')
}
const app = createClient({ url: process.env.DATABASE_URL })
const admin = createClient({ url: process.env.SUPERADMIN_DATABASE_URL })
const tenantId = randomUUID()
const ctx = {
  tenantId,
  isSuperAdmin: false,
  permissions: new Set(['documents.read']),
  db: (run: Parameters<RequestContext['db']>[0]) => withTenant(app.db, tenantId, run),
} as unknown as RequestContext

async function sign(reference: string, externalName: string, deletedAt?: Date) {
  const [assessment] = await admin.db
    .insert(hazidAssessments)
    .values({ tenantId, reference, occurredAt: new Date(), deletedAt })
    .returning()
  const [signature] = await admin.db
    .insert(hazidAssessmentSignatures)
    .values({
      tenantId,
      assessmentId: assessment!.id,
      signatureType: 'external',
      externalName,
      signedAt: new Date(),
    })
    .returning()
  return signature!.id
}

beforeAll(async () => {
  await admin.db.insert(tenants).values({ id: tenantId, slug: tenantId, name: 'Entity source' })
})
afterAll(async () => {
  await admin.db.delete(tenants).where(eq(tenants.id, tenantId))
  await Promise.all([app.sql.end(), admin.sql.end()])
})

it('leaves out the signatures of a deleted hazard assessment', async () => {
  const live = await sign('HA-1', 'Live signer')
  const deleted = await sign('HA-2', 'Gone signer', new Date())
  const entity = publicApiEntity('hazid_signatures')!
  const page = await readEntityRows(ctx, entity, new URLSearchParams())
  expect(page.data).toEqual([
    expect.objectContaining({ id: live, assessment_id: 'HA-1', external_name: 'Live signer' }),
  ])
  expect(page.pagination.total).toBe(1)
  expect(await getEntityRecord(ctx, entity, live)).toMatchObject({ external_name: 'Live signer' })
  expect(await getEntityRecord(ctx, entity, deleted)).toBeNull()
})

it.each(PUBLIC_API_ENTITIES.map((entity) => [entity.key, entity] as const))(
  'reads %s',
  async (_key, entity) => {
    await expect(readEntityRows(ctx, entity, new URLSearchParams())).resolves.toBeDefined()
  },
)
