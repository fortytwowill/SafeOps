import { randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { createClient, withTenant } from '@beaconhs/db'
import { insightCards, insightDashboards, tenants, users } from '@beaconhs/db/schema'
import type { RequestContext } from '@beaconhs/tenant'

let ctx: RequestContext
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/auth', () => ({ requireRequestContext: async () => ctx }))
vi.mock('@/lib/audit', () => ({ recordAudit: vi.fn(), recordAuditInTransaction: vi.fn() }))
import {
  deleteDashboard,
  renameDashboard,
  saveDashboardLayout,
  saveDashboardParams,
} from './_actions'
import { deleteCard, updateCard } from './cards/_actions'

for (const url of [process.env.DATABASE_URL, process.env.SUPERADMIN_DATABASE_URL]) {
  if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname))
    throw new Error('This test requires an isolated localhost database')
}
const app = createClient({ url: process.env.DATABASE_URL })
const admin = createClient({ url: process.env.SUPERADMIN_DATABASE_URL })
const tenantId = randomUUID()
const userId = randomUUID()

function as(...permissions: string[]) {
  ctx = {
    tenantId,
    userId,
    membership: null,
    isSuperAdmin: false,
    permissions: new Set([
      'insights.read',
      'insights.create',
      'incidents.read.all',
      ...permissions,
    ]),
    scopes: [],
    db: (run: Parameters<RequestContext['db']>[0]) => withTenant(app.db, tenantId, run),
  } as unknown as RequestContext
}

beforeAll(async () => {
  await admin.db.insert(tenants).values({ id: tenantId, slug: tenantId, name: 'Published' })
  await admin.db.insert(users).values({ id: userId, name: 'U', email: `${userId}@example.com` })
})
afterAll(async () => {
  await admin.db.delete(tenants).where(eq(tenants.id, tenantId))
  await admin.db.delete(users).where(eq(users.id, userId))
  await Promise.all([app.sql.end(), admin.sql.end()])
})

it('lets an owner change a published dashboard only with the publish permission', async () => {
  const create = async (status: 'draft' | 'published') => {
    const [row] = await admin.db
      .insert(insightDashboards)
      .values({ tenantId, userId, name: 'Before', status, layout: { widgets: [] } })
      .returning()
    return row!.id
  }
  const id = await create('published')
  const edits = (target: string) => [
    renameDashboard(target, 'After'),
    saveDashboardLayout({ id: target, layout: { widgets: [] } }),
    saveDashboardParams({ id: target, params: [], paramMap: {} }),
  ]
  as()
  const refused = await Promise.all([...edits(id), deleteDashboard(id)])
  expect(refused.map((r) => r.ok)).toEqual([false, false, false, false])
  const [row] = await admin.db.select().from(insightDashboards).where(eq(insightDashboards.id, id))
  expect(row).toMatchObject({ name: 'Before', deletedAt: null })

  const own = await Promise.all(edits(await create('draft')))
  expect(own.map((r) => r.ok)).toEqual([true, true, true])
  as('insights.publish')
  expect((await Promise.all(edits(id))).map((r) => r.ok)).toEqual([true, true, true])
})

it('lets an author change a published card only with the publish permission', async () => {
  const query = {
    version: 'bhql/1',
    display: 'table',
    pivot: null,
    stages: [{ source: 'incidents', aggregations: [{ fn: 'count', alias: 'count' }] }],
  } as never
  const [card] = await admin.db
    .insert(insightCards)
    .values({
      tenantId,
      createdBy: userId,
      name: 'Before',
      status: 'published',
      query,
      vizType: 'table',
    })
    .returning()
  const edit = { id: card!.id, name: 'After', query, vizType: 'table' }
  as()
  expect((await updateCard(edit)).ok).toBe(false)
  expect((await deleteCard(card!.id)).ok).toBe(false)
  const [row] = await admin.db.select().from(insightCards).where(eq(insightCards.id, card!.id))
  expect(row).toMatchObject({ name: 'Before', deletedAt: null })
  as('insights.publish')
  expect((await updateCard(edit)).ok).toBe(true)
})
