import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import type { RequestContext } from '@beaconhs/tenant'

let current: RequestContext
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/auth', () => ({ requireRequestContext: async () => current }))
const stored = vi.hoisted(() => new Map<string, { body: Buffer; contentType: string }>())
vi.mock('@beaconhs/storage', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@beaconhs/storage')>()),
  putObject: async (o: { key: string; body: Buffer; contentType: string }) => stored.set(o.key, o),
  getObject: async ({ key }: { key: string }) => stored.get(key)!.body,
  headObject: async ({ key }: { key: string }) => ({
    contentLength: stored.get(key)!.body.length,
    contentType: stored.get(key)!.contentType,
  }),
  deleteObject: async ({ key }: { key: string }) => stored.delete(key),
}))
vi.mock('@/lib/audit', () => ({ recordAudit: vi.fn() }))
const run = vi.hoisted(() => vi.fn(async () => ({ ran: [], failed: [] })))
vi.mock('./execute-flow-plan', () => ({ executeFlowPlan: run }))
import { eq, inArray } from 'drizzle-orm'
import { createClient, withTenant } from '@beaconhs/db'
import {
  attachments,
  correctiveActions,
  flowGates,
  formAutomations,
  formResponses,
  formTemplates,
  formTemplateVersions,
  journalEntries,
  storageObjectDeletionOutbox,
  tenants,
  tenantUsers,
  users,
} from '@beaconhs/db/schema'
import { resolveFlowGate } from './gate-actions'
import { getPendingFlowGatesForSubject } from './gate-store'
import { resumeFlowGateNow } from './resume-flow-gate'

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
    await withTenant(admin.db, tenantId, async (tx) => {
      await tx.delete(flowGates).where(eq(flowGates.tenantId, tenantId))
      await tx.delete(attachments).where(eq(attachments.tenantId, tenantId))
      await tx
        .delete(storageObjectDeletionOutbox)
        .where(eq(storageObjectDeletionOutbox.tenantId, tenantId))
    })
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
  signatureRequired?: boolean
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
      signatureRequired: subject.signatureRequired,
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

it('approves a gate that asks for a signature only with one, and keeps it', async () => {
  const [ca] = await admin.db
    .insert(correctiveActions)
    .values({ tenantId, reference: 'CA-2', title: 'Ladder', ownerTenantUserId: otherMemberId })
    .returning()
  const signed = () =>
    gate({
      subjectType: 'module',
      subjectKey: 'corrective-actions',
      subjectId: ca!.id,
      assignee: membershipId,
      signatureRequired: true,
    })
  const signatureDataUrl =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
  as()
  const gateId = await signed()
  for (const missing of [undefined, null, '', 'data:image/png;base64,AAAA'])
    expect(
      await resolveFlowGate({ gateId, decision: 'approve', signatureDataUrl: missing }),
    ).toEqual({ ok: false, error: 'Sign to approve.' })

  // Two approvals at once: one wins, and the other leaves no signature behind.
  const results = await Promise.all(
    [1, 2].map(() => resolveFlowGate({ gateId, decision: 'approve', signatureDataUrl })),
  )
  expect(results.filter((result) => result.ok)).toHaveLength(1)
  const [row] = await admin.db.select().from(flowGates).where(eq(flowGates.id, gateId))
  const files = await admin.db.select().from(attachments).where(eq(attachments.tenantId, tenantId))
  expect(row).toMatchObject({ status: 'approved', decidedByTenantUserId: membershipId })
  expect(files.map((file) => [file.id, file.uploadedBy])).toEqual([
    [row!.signatureAttachmentId, userId],
  ])
  expect([...stored.keys()]).toEqual([files[0]!.r2Key])

  // Refusing needs no signature.
  expect(await resolveFlowGate({ gateId: await signed(), decision: 'reject' })).toEqual({
    ok: true,
  })
})

it('refuses a decision and runs no branch once the flow is off or the record is deleted', async () => {
  const [ca] = await admin.db
    .insert(correctiveActions)
    .values({ tenantId, reference: 'CA-3', title: 'Hoist', ownerTenantUserId: otherMemberId })
    .returning()
  const pending = () =>
    gate({
      subjectType: 'module',
      subjectKey: 'corrective-actions',
      subjectId: ca!.id,
      assignee: membershipId,
    })
  const setFlow = async (gateId: string, enabled: boolean) => {
    const [row] = await admin.db.select().from(flowGates).where(eq(flowGates.id, gateId))
    await admin.db
      .update(formAutomations)
      .set({ enabled })
      .where(eq(formAutomations.id, row!.flowId))
  }
  const listed = async () =>
    (await getPendingFlowGatesForSubject(current, 'module', ca!.id, false)).map((row) => row.id)
  const notFound = { ok: false, error: 'Approval not found' }
  as()

  const switchedOff = await pending()
  expect(await listed()).toEqual([switchedOff])
  await setFlow(switchedOff, false)
  expect(await approve(switchedOff)).toEqual(notFound)
  expect(await listed()).toEqual([])

  const decided = await pending()
  expect(await approve(decided)).toEqual({ ok: true })
  const archived = await pending()
  await admin.db
    .update(correctiveActions)
    .set({ deletedAt: new Date() })
    .where(eq(correctiveActions.id, ca!.id))
  expect(await approve(archived)).toEqual(notFound)

  run.mockClear()
  await resumeFlowGateNow(current, decided, 'approve', randomUUID())
  expect(run).not.toHaveBeenCalled()
})
