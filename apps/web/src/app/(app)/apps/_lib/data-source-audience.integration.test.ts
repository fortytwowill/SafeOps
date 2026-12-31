import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import type { RequestContext } from '@beaconhs/tenant'

const auth = vi.hoisted(() => ({ context: null as RequestContext | null }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/auth', () => ({ requireRequestContext: async () => auth.context }))

import { eq } from 'drizzle-orm'
import { createClient, withTenant } from '@beaconhs/db'
import {
  dataSourceRows,
  dataSources,
  formResponses,
  formTemplates,
  formTemplateVersions,
  roleAssignments,
  roles,
  tenants,
  tenantUsers,
  users,
} from '@beaconhs/db/schema'
import { aggregateDataSource, queryDataSource } from './data-sources'

const url = process.env.DATABASE_URL
const adminUrl = process.env.SUPERADMIN_DATABASE_URL
for (const value of [url, adminUrl]) {
  if (!value || !['localhost', '127.0.0.1'].includes(new URL(value).hostname)) {
    throw new Error('Data source tests require an isolated localhost database')
  }
}
const app = createClient({ url, max: 2 })
const admin = createClient({ url: adminUrl, max: 2 })
const tenantId = randomUUID()
const user = { id: randomUUID(), member: randomUUID() }
const role = { id: randomUUID(), key: 'supervisor' }
const templateId = randomUUID()

function signIn(...permissions: string[]) {
  auth.context = {
    tenantId,
    userId: user.id,
    membership: { id: user.member, displayName: 'Member' },
    personId: null,
    isSuperAdmin: false,
    permissions: new Set(permissions),
    scopes: [{ type: 'tenant' }],
    db: (run) => withTenant(app.db, tenantId, run),
  } as RequestContext
}

beforeAll(async () => {
  const db = admin.db
  await db.insert(tenants).values({ id: tenantId, slug: tenantId, name: 'Sources' })
  await db.insert(users).values({ id: user.id, name: 'Member', email: `${user.id}@example.test` })
  await db
    .insert(tenantUsers)
    .values({ id: user.member, tenantId, userId: user.id, status: 'active' })
  await db.insert(roles).values({ ...role, tenantId, name: 'Supervisor', permissions: [] })
  await db.insert(roleAssignments).values({
    tenantId,
    tenantUserId: user.member,
    roleId: role.id,
    scope: { type: 'tenant' },
  })
  await db.insert(formTemplates).values({
    id: templateId,
    tenantId,
    key: 'private',
    name: 'Private app',
    status: 'published',
    allowedRoles: ['hr'],
  })
  const [version] = await db
    .insert(formTemplateVersions)
    .values({ tenantId, templateId, version: 1, schema: { schemaVersion: 1 } as never })
    .returning()
  await db.insert(formResponses).values({
    tenantId,
    templateId,
    templateVersionId: version!.id,
    status: 'submitted',
    submittedAt: new Date(),
    data: { note: 'confidential' },
  })
  await db.insert(dataSources).values({
    tenantId,
    key: 'private-records',
    name: 'Private records',
    kind: 'responses',
    columns: [{ key: 'note', label: 'Note', type: 'text' }] as never,
    config: { templateId },
  })
})
afterAll(async () => {
  await admin.db.delete(tenants).where(eq(tenants.id, tenantId))
  await admin.db.delete(users).where(eq(users.id, user.id))
  await app.sql.end()
  await admin.sql.end()
})

const read = async () => ({
  rows: (await queryDataSource({ sourceKey: 'private-records', templateId })).rows.map(
    (row) => row.note,
  ),
  total: (await aggregateDataSource({ sourceKey: 'private-records', templateId, fn: 'count' }))
    .total,
})
const setApp = (values: Partial<typeof formTemplates.$inferInsert>) =>
  admin.db.update(formTemplates).set(values).where(eq(formTemplates.id, templateId))

it('gives the answers of an app only to members who may browse its records', async () => {
  signIn('forms.response.read.all')
  expect(await read()).toEqual({ rows: [], total: 0 })

  await setApp({ allowedRoles: [role.key] })
  expect(await read()).toEqual({ rows: ['confidential'], total: 1 })

  await setApp({ status: 'archived' })
  expect(await read()).toEqual({ rows: [], total: 0 })

  signIn('forms.response.read.all', 'forms.template.create')
  expect(await read()).toEqual({ rows: ['confidential'], total: 1 })
})

it('gives reference rows only through an app that uses them and the member may open', async () => {
  const [source] = await admin.db
    .insert(dataSources)
    .values({
      tenantId,
      key: 'rates',
      name: 'Rates',
      kind: 'reference',
      columns: [{ key: 'rate', label: 'Rate', type: 'text' }] as never,
    })
    .returning()
  await admin.db
    .insert(dataSourceRows)
    .values({ tenantId, dataSourceId: source!.id, data: { rate: '85' } })
  const rates = async (template = templateId) => [
    (await queryDataSource({ sourceKey: 'rates', templateId: template })).total,
    (await aggregateDataSource({ sourceKey: 'rates', templateId: template, fn: 'count' })).total,
  ]
  const setSchema = (schema: object) =>
    admin.db
      .update(formTemplateVersions)
      .set({ schema: { schemaVersion: 1, ...schema } as never })
      .where(eq(formTemplateVersions.templateId, templateId))
  const bound = { sections: [{ fields: [{ binding: { sourceKey: 'rates' } }] }] }

  await setApp({ status: 'published', allowedRoles: [role.key] })
  signIn('forms.response.create')
  expect(await rates()).toEqual([0, 0])
  await setSchema(bound)
  expect(await rates()).toEqual([1, 1])
  expect(await rates('nonsense' as never)).toEqual([0, 0])

  await setApp({ allowedRoles: ['hr'] })
  expect(await rates()).toEqual([0, 0])
  signIn('forms.template.create')
  expect(await rates()).toEqual([1, 1])
})

it('groups an aggregate by a column', async () => {
  signIn('forms.response.read.all', 'forms.template.create')
  const groups = async (sourceKey: string, groupBy: string) =>
    (await aggregateDataSource({ sourceKey, templateId, fn: 'count', groupBy })).groups
  expect(await groups('private-records', 'note')).toEqual([{ key: 'confidential', value: 1 }])
  expect(await groups('rates', 'rate')).toEqual([{ key: '85', value: 1 }])
})
