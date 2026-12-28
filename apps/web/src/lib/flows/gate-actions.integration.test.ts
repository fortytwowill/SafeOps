import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import type { RequestContext } from '@beaconhs/tenant'

let current: RequestContext
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/auth', () => ({ requireRequestContext: async () => current }))
vi.mock('@/lib/audit', () => ({ recordAudit: vi.fn() }))
import { eq, inArray } from 'drizzle-orm'
import { createClient, withTenant } from '@beaconhs/db'
import {
  correctiveActions,
  flowGates,
  formAutomations,
  formResponses,
  formTemplates,
  formTemplateVersions,
  journalEntries,
  tenants,
  tenantUsers,
  users,
} from '@beaconhs/db/schema'
import { resolveFlowGate } from './gate-actions'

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
const otherId = randomUUID()
const otherMemberId = randomUUID()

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
  const [owner] = await admin.db
    .insert(users)
    .values({ name: 'Owner', email: `${otherId}@example.com`, id: otherId })
    .returning()
  await admin.db.insert(tenantUsers).values({ id: otherMemberId, tenantId, userId: owner!.id })
})
afterAll(async () => {
  try {
    await admin.db.delete(tenants).where(eq(tenants.id, tenantId))
    await admin.db.delete(users).where(inArray(users.id, [userId, otherId]))
  } finally {
    await app.sql.end()
    await admin.sql.end()
  }
})

/** A pending gate on a record that belongs to the other member. */
async function gate(subject: {
  subjectType: 'module' | 'form_template'
  subjectKey?: string
  subjectId: string
  templateId?: string
  assignee?: string
}) {
  const [flow] = await admin.db
    .insert(formAutomations)
    .values({
      tenantId,
      subjectType: subject.subjectType,
      subjectKey: subject.subjectKey,
      templateId: subject.templateId,
      name: 'Approval',
      graph: { schemaVersion: 1, nodes: [], edges: [] },
    })
    .returning()
  const [row] = await admin.db
    .insert(flowGates)
    .values({
      tenantId,
      subjectType: subject.subjectType,
      subjectKey: subject.subjectKey,
      subjectId: subject.subjectId,
      flowId: flow!.id,
      nodeId: 'gate',
      title: 'Approve',
      assigneeTenantUserId: subject.assignee ?? otherMemberId,
    })
    .returning()
  return row!.id
}
const approve = (gateId: string) => resolveFlowGate({ gateId, decision: 'approve' })

it('lets a manager decide only for records they can see', async () => {
  const [ca] = await admin.db
    .insert(correctiveActions)
    .values({ tenantId, reference: 'CA-1', title: 'Guard rail', ownerTenantUserId: otherMemberId })
    .returning()
  const [journal] = await admin.db
    .insert(journalEntries)
    .values({
      tenantId,
      reference: 'JRN-1',
      entryDate: '2026-01-01',
      createdByTenantUserId: otherMemberId,
    })
    .returning()
  for (const [subjectKey, subjectId, manage, readAll] of [
    ['corrective-actions', ca!.id, 'ca.update', 'ca.read.all'],
    ['journals', journal!.id, 'journals.assign', 'journals.read.all'],
  ] as const) {
    const gateId = await gate({ subjectType: 'module', subjectKey, subjectId })
    // `ca.manage` may replace `ca.update` as the management permission.
    as(manage, 'ca.manage')
    expect(await approve(gateId)).toEqual({ ok: false, error: 'Approval not found' })
    as(manage, 'ca.manage', readAll)
    expect(await approve(gateId)).toEqual({ ok: true })

    // The named approver needs no management permission.
    const mine = await gate({
      subjectType: 'module',
      subjectKey,
      subjectId,
      assignee: membershipId,
    })
    as()
    expect(await approve(mine)).toEqual({ ok: true })
  }
})

it('does not let a reader of all form responses decide for the approver', async () => {
  const [template] = await admin.db
    .insert(formTemplates)
    .values({ tenantId, key: 'permit', name: 'Permit', category: 'other', status: 'published' })
    .returning()
  const [version] = await admin.db
    .insert(formTemplateVersions)
    .values({ tenantId, templateId: template!.id, version: 1, schema: {} as never })
    .returning()
  const [response] = await admin.db
    .insert(formResponses)
    .values({
      tenantId,
      templateId: template!.id,
      templateVersionId: version!.id,
      submittedBy: otherMemberId,
      data: {},
    })
    .returning()
  const gateId = await gate({
    subjectType: 'form_template',
    templateId: template!.id,
    subjectId: response!.id,
  })
  as('forms.response.read.all', 'forms.response.create')
  expect(await approve(gateId)).toEqual({
    ok: false,
    error: 'You are not the approver for this gate',
  })
  as('forms.response.read.all', 'forms.response.create', 'forms.template.create')
  expect(await approve(gateId)).toEqual({ ok: true })
})
