import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { RequestContext } from '@beaconhs/tenant'

vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/audit', () => ({ recordAudit: vi.fn(), recordAuditInTransaction: vi.fn() }))

import { createClient, withTenant } from '@beaconhs/db'
import {
  apiKeys,
  correctiveActions,
  domainEventOutbox,
  formResponses,
  formTemplates,
  formTemplateVersions,
  incidents,
  ppeItems,
  ppeTypes,
  tenantNotificationPolicy,
  tenants,
} from '@beaconhs/db/schema'
import { authenticateApiKey } from './auth'
import { PUBLIC_API_ENTITIES, publicApiEntity } from './permissions'
import { readEntityRows } from './query'
import { createEntity, patchEntity } from './write'

const url = process.env.DATABASE_URL,
  adminUrl = process.env.SUPERADMIN_DATABASE_URL
for (const value of [url, adminUrl]) {
  if (!value || !['localhost', '127.0.0.1'].includes(new URL(value).hostname))
    throw new Error('API tests require an isolated localhost database')
}
const app = createClient({ url, max: 2 }),
  admin = createClient({ url: adminUrl, max: 2 })
const tenantId = randomUUID()
const ids = {
  ppeType: randomUUID(),
  incident: randomUUID(),
  action: randomUUID(),
  template: randomUUID(),
  version: randomUUID(),
  response: randomUUID(),
}
const token = `bhs_live_${randomBytes(32).toString('base64url')}`
const ctx = {
  tenantId,
  userId: randomUUID(),
  membership: null,
  isSuperAdmin: false,
  permissions: new Set<string>(['incidents.read.all', 'ca.read.all', 'equipment.read.all']),
  scopes: [],
  timezone: 'UTC',
  db: (run: Parameters<RequestContext['db']>[0]) => withTenant(app.db, tenantId, run),
} as unknown as RequestContext

beforeAll(async () => {
  await admin.db.insert(tenants).values({ id: tenantId, slug: tenantId, name: 'API fixes' })
  await admin.db.insert(ppeTypes).values({
    id: ids.ppeType,
    tenantId,
    name: 'Harness',
    category: 'fall_protection',
  })
  await admin.db.insert(incidents).values({
    id: ids.incident,
    tenantId,
    reference: 'INC-1',
    type: 'injury',
    severity: 'lost_time',
    title: 'Fall',
    occurredAt: new Date('2026-01-01T00:00:00Z'),
  })
  await admin.db.insert(formTemplates).values({
    id: ids.template,
    tenantId,
    key: 'source',
    name: 'Source',
    category: 'inspection',
  })
  await admin.db.insert(formTemplateVersions).values({
    id: ids.version,
    tenantId,
    templateId: ids.template,
    version: 1,
    schema: { version: 1, sections: [] } as never,
  })
  await admin.db.insert(formResponses).values({
    id: ids.response,
    tenantId,
    templateId: ids.template,
    templateVersionId: ids.version,
  })
  await admin.db.insert(correctiveActions).values([
    {
      id: ids.action,
      tenantId,
      reference: 'CA-1',
      title: 'Live',
      sourceEntityType: 'form_response',
      sourceEntityId: ids.response,
      sourceFormResponseId: ids.response,
    },
    { tenantId, reference: 'CA-2', title: 'Also live' },
    { tenantId, reference: 'CA-3', title: 'Archived', deletedAt: new Date() },
  ])
})
afterAll(async () => {
  try {
    await admin.db.delete(tenants).where(eq(tenants.id, tenantId))
  } finally {
    await app.sql.end()
    await admin.sql.end()
  }
})

const list = (key: string, query = '') =>
  readEntityRows(ctx, publicApiEntity(key)!, new URLSearchParams(query))

describe('public API', () => {
  it('pages every entity', async () => {
    for (const entity of PUBLIC_API_ENTITIES) await list(entity.key, 'offset=1')
  })

  it('returns a full page without a limit and leaves out archived view rows', async () => {
    const page = await list('corrective_actions')
    expect(page.pagination).toMatchObject({ limit: 50, total: 2 })
    expect(page.data.map((row) => row.title).sort()).toEqual(['Also live', 'Live'])
  })

  it('refuses an empty in filter instead of returning everything', async () => {
    await expect(list('corrective_actions', 'title__in=')).rejects.toThrow('at least one value')
  })

  it('rejects a null date instead of storing 1970', async () => {
    await expect(
      patchEntity(ctx, 'incidents', ids.incident, { occurredAt: null }),
    ).rejects.toThrow()
    const [row] = await admin.db.select().from(incidents).where(eq(incidents.id, ids.incident))
    expect(row!.occurredAt).toEqual(new Date('2026-01-01T00:00:00Z'))
  })

  it('announces an incident status change once', async () => {
    const events = async () =>
      (
        await admin.db
          .select()
          .from(domainEventOutbox)
          .where(eq(domainEventOutbox.tenantId, tenantId))
      ).filter((event) => event.eventType === 'incident.status_changed')
    await patchEntity(ctx, 'incidents', ids.incident, { status: 'under_investigation' })
    await patchEntity(ctx, 'incidents', ids.incident, { status: 'under_investigation' })
    expect(await events()).toHaveLength(1)
  })

  it('drops the form response link when the source type changes', async () => {
    await patchEntity(ctx, 'corrective_actions', ids.action, { sourceEntityType: 'audit' })
    const [row] = await admin.db
      .select()
      .from(correctiveActions)
      .where(eq(correctiveActions.id, ids.action))
    expect(row).toMatchObject({ sourceEntityId: ids.response, sourceFormResponseId: null })
  })

  it('refuses a PPE serial number that differs only by spaces', async () => {
    await admin.db.insert(ppeItems).values({ tenantId, typeId: ids.ppeType, serialNumber: 'SN-1' })
    await expect(
      createEntity(ctx, 'ppe', { typeId: ids.ppeType, serialNumber: ' SN-1 ' }),
    ).rejects.toThrow('already exists')
  })

  it('gives an API key the workspace time zone', async () => {
    await admin.db.insert(tenantNotificationPolicy).values({ tenantId, scanTimezone: 'Asia/Tokyo' })
    await admin.db.insert(apiKeys).values({
      tenantId,
      name: 'Zone',
      keyHash: createHash('sha256').update(token).digest('hex'),
      prefix: token.slice(0, 8),
    } as never)
    const auth = await authenticateApiKey(
      new Request('http://localhost/api/v1/incidents', {
        headers: { authorization: `Bearer ${token}` },
      }),
    )
    expect(auth.ctx.timezone).toBe('Asia/Tokyo')
  })
})
