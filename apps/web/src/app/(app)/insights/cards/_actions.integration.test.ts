import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import type { RequestContext } from '@beaconhs/tenant'

let current: RequestContext
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/auth', () => ({ requireRequestContext: async () => current }))
vi.mock('@/lib/audit', () => ({ recordAudit: vi.fn(), recordAuditInTransaction: vi.fn() }))
import { eq } from 'drizzle-orm'
import { createClient, withTenant } from '@beaconhs/db'
import { formTemplates, insightCards, tenants, tenantUsers, users } from '@beaconhs/db/schema'
import { createCard, previewCard, updateCard } from './_actions'
import { loadStudioEntities } from './_data'
import { previewReportDefinition } from '../../reports/_studio/actions'
import { runAuthorizedBhql } from '@/lib/analytics-access'

const url = process.env.DATABASE_URL
const adminUrl = process.env.SUPERADMIN_DATABASE_URL
for (const value of [url, adminUrl]) {
  if (!value || !['localhost', '127.0.0.1', '::1', '[::1]'].includes(new URL(value).hostname))
    throw new Error('This test requires an isolated localhost database')
}
const app = createClient({ url, max: 2 })
const admin = createClient({ url: adminUrl, max: 2 })
const tenantId = randomUUID()
const userId = randomUUID()
const membershipId = randomUUID()

function as(...permissions: string[]): RequestContext {
  current = {
    tenantId,
    userId,
    membership: { id: membershipId, displayName: 'Member' },
    personId: null,
    isSuperAdmin: false,
    permissions: new Set(permissions),
    scopes: [],
    timezone: 'America/Toronto',
    locale: 'en',
    defaultLocale: 'en',
    enabledLocales: ['en'],
    localeOverride: null,
    db: (run) => withTenant(app.db, tenantId, run),
  }
  return current
}

beforeAll(async () => {
  await admin.db.insert(tenants).values({ id: tenantId, slug: tenantId, name: 'Test' })
  await admin.db.insert(users).values({ id: userId, name: 'U', email: `${userId}@example.com` })
  await admin.db.insert(tenantUsers).values({ id: membershipId, tenantId, userId })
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

const query = {
  version: 'bhql/1',
  display: 'table',
  pivot: null,
  stages: [{ source: 'incidents', aggregations: [{ fn: 'count', alias: 'count' }] }],
}
const report = {
  schemaVersion: 1,
  id: 'incidents',
  slug: 'incidents',
  name: 'Incidents',
  query: { entity: 'incidents', columns: ['reference'] },
  layout: {},
} as never

it('builds cards and reports only on modules whose every record the author may read', async () => {
  as('insights.create', 'reports.builder', 'incidents.read.site')
  expect(await previewCard({ query })).toEqual({
    ok: false,
    error: expect.stringContaining('Unknown source'),
  })
  expect(await createCard({ name: 'Incidents', query, vizType: 'table' })).toMatchObject({
    ok: false,
  })
  await expect(previewReportDefinition(report)).rejects.toThrow('Unknown report entity')

  as('insights.create', 'reports.builder', 'incidents.read.all')
  await expect(previewReportDefinition(report)).resolves.toMatchObject({})
  expect(await previewCard({ query })).toMatchObject({ ok: true })
  expect(await createCard({ name: 'Incidents', query, vizType: 'table' })).toMatchObject({
    ok: true,
  })

  // A stored card shows every record too, so its reader needs the same permission.
  await expect(runAuthorizedBhql(as('insights.read'), query)).rejects.toThrow('Unknown source')
  expect(await runAuthorizedBhql(as('insights.read', 'incidents.read.all'), query)).toMatchObject({
    rowCount: 1,
  })
})

it('keeps the choices of a dashboard filter for viewers who may not build on its app', async () => {
  const [template] = await admin.db
    .insert(formTemplates)
    .values({ tenantId, key: 'daily-check', name: 'Daily check', status: 'published' })
    .returning()
  const source = `form_responses:${template!.id}`
  const keys = async (opts?: { authoring: boolean }) =>
    (await loadStudioEntities(as('insights.read', 'forms.response.create'), opts)).map((e) => e.key)
  expect(await keys()).not.toContain(source)
  expect(await keys({ authoring: false })).toContain(source)
})

it('refuses a card whose display settings its viewers cannot render', async () => {
  as('insights.create', 'incidents.read.all')
  const card = { name: 'Broken', query, vizType: 'table' }
  expect(await createCard({ ...card, vizSettings: { conditionalFormats: 'x' } })).toEqual({
    ok: false,
    error: 'Invalid Card.',
  })
})

it('never shows the text of a database error', async () => {
  as('insights.create', 'incidents.read.all')
  const bad = {
    ...query,
    stages: [
      {
        ...query.stages[0],
        filter: {
          combinator: 'and',
          rules: [{ field: 'occurred_at', op: 'gte', value: 'not-a-date' }],
        },
      },
    ],
  }
  const log = vi.spyOn(console, 'error').mockImplementation(() => {})
  expect(await previewCard({ query: bad })).toEqual({
    ok: false,
    error: 'Could not run this card.',
  })
  expect(log).toHaveBeenCalledOnce()
  log.mockRestore()
})

it('uses only the metrics that the author of a card is offered', async () => {
  const metric = async (values: Partial<typeof insightCards.$inferInsert>) => {
    const [row] = await admin.db
      .insert(insightCards)
      .values({
        tenantId,
        name: 'Metric',
        kind: 'metric',
        query,
        vizType: 'kpi',
        ...values,
      } as never)
      .returning({ id: insightCards.id })
    return row!.id
  }
  const using = (metricId: string) => ({
    ...query,
    stages: [{ ...query.stages[0], metricRefs: [{ metricId, alias: 'metric', on: [] }] }],
  })
  as('insights.create', 'incidents.read.all')
  const save = (metricId: string) =>
    createCard({ name: 'Uses a metric', query: using(metricId), vizType: 'table' })

  for (const hidden of [
    await metric({ status: 'draft' }),
    await metric({ status: 'published', allowedRoles: ['executive'] }),
  ]) {
    expect(await previewCard({ query: using(hidden) })).toMatchObject({ ok: false })
    expect(await save(hidden)).toMatchObject({ ok: false })
  }
  const shared = await metric({ status: 'published' })
  expect(await previewCard({ query: using(shared) })).toMatchObject({ ok: true })
  expect(await previewCard({ query: using(await metric({ createdBy: userId })) })).toMatchObject({
    ok: true,
  })

  // A metric that is withdrawn later does not lock the cards that use it.
  const card = await save(shared)
  if (!card.ok) throw new Error(card.error)
  await admin.db.update(insightCards).set({ status: 'draft' }).where(eq(insightCards.id, shared))
  expect(
    await updateCard({ id: card.id, name: 'Renamed', query: using(shared), vizType: 'table' }),
  ).toEqual({ ok: true })
})
