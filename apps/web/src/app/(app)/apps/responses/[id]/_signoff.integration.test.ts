import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import type { RequestContext } from '@beaconhs/tenant'

const auth = vi.hoisted(() => ({ context: null as RequestContext | null }))
const audit = vi.hoisted(() => ({ record: vi.fn(), inTransaction: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/auth', () => ({ requireRequestContext: async () => auth.context }))
vi.mock('@/lib/audit', () => ({
  recordAudit: audit.record,
  recordAuditInTransaction: audit.inTransaction,
}))
vi.mock('@/lib/signature-storage', () => ({
  withStoredSignatureAttachment: (
    ctx: RequestContext,
    _ink: string,
    write: (tx: unknown, attachmentId: string) => Promise<void>,
  ) =>
    ctx.db(async (tx) => {
      const [stored] = await tx
        .insert(attachments)
        .values({
          tenantId: ctx.tenantId,
          kind: 'signature',
          r2Key: `t/${ctx.tenantId}/${randomUUID()}.png`,
          filename: 'signature.png',
          contentType: 'image/png',
          sizeBytes: 1,
        })
        .returning()
      await write(tx, stored!.id)
    }),
}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/effective-roles', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@/lib/effective-roles')>()
  return {
    ...mod,
    getEffectiveRoleKeys: async (ctx: RequestContext, tx?: never) =>
      ctx.membership?.id === 'super-admin' ? new Set<string>() : mod.getEffectiveRoleKeys(ctx, tx),
  }
})

import { and, eq } from 'drizzle-orm'
import { createClient, withTenant } from '@beaconhs/db'
import {
  attachments,
  domainEventOutbox,
  formResponses,
  formResponseSteps,
  formTemplates,
  formTemplateVersions,
  orgUnits,
  people,
  roleAssignments,
  roles,
  storageObjectDeletionOutbox,
  tenants,
  tenantUsers,
  users,
  type FormSchemaV1,
} from '@beaconhs/db/schema'
import { createFormFlowAdapter } from '@/app/(app)/apps/_lib/form-flow-adapter'
import { saveAppRecordEdits } from '@/app/(app)/apps/_lib/record-edits'
import { advanceWorkflowStep, rejectWorkflowStep, signWorkflowStep } from './_actions'
import {
  finalizeResponse,
  lockResponse,
  reopenResponse,
  unlockResponse,
} from './_lifecycle-actions'

const url = process.env.DATABASE_URL
const adminUrl = process.env.SUPERADMIN_DATABASE_URL
for (const value of [url, adminUrl]) {
  if (!value || !['localhost', '127.0.0.1'].includes(new URL(value).hostname)) {
    throw new Error('Sign-off tests require an isolated localhost database')
  }
}
const app = createClient({ url, max: 2 })
const admin = createClient({ url: adminUrl, max: 2 })
const tenantId = randomUUID()
const user = { id: randomUUID(), member: randomUUID() }
const templateId = randomUUID()
const versionId = randomUUID()
const responseId = randomUUID()
const schema = {
  schemaVersion: 1,
  title: { en: 'Permit' },
  sections: [
    {
      id: 'main',
      title: { en: 'Main' },
      fields: [
        { id: 'note', type: 'text', label: { en: 'Note' } },
        { id: 'lead', type: 'person_picker', label: { en: 'Lead' } },
        { id: 'site', type: 'site_picker', label: { en: 'Site' } },
      ],
    },
  ],
  workflow: {
    steps: [
      {
        key: 'approve',
        label: { en: 'Approve' },
        assignee: { type: 'expression', expr: '$submitter' },
        signatureRequired: false,
      },
    ],
  },
} as unknown as FormSchemaV1

beforeAll(async () => {
  const db = admin.db
  await db.insert(tenants).values({ id: tenantId, slug: tenantId, name: 'Sign-off' })
  await db.insert(users).values({ id: user.id, name: 'Owner', email: `${user.id}@example.test` })
  await db
    .insert(tenantUsers)
    .values({ id: user.member, tenantId, userId: user.id, status: 'active' })
  await db
    .insert(formTemplates)
    .values({ id: templateId, tenantId, key: 'permit', name: 'Permit', status: 'published' })
  await db
    .insert(formTemplateVersions)
    .values({ id: versionId, tenantId, templateId, version: 1, schema })
  auth.context = {
    tenantId,
    userId: user.id,
    membership: { id: user.member, displayName: 'Owner' },
    personId: null,
    isSuperAdmin: false,
    locale: 'en',
    permissions: new Set(['forms.response.create', 'forms.response.update.own']),
    scopes: [{ type: 'self' }],
    db: (run) => withTenant(app.db, tenantId, run),
  } as RequestContext
})
beforeEach(async () => {
  audit.record.mockClear()
  audit.inTransaction.mockClear()
  await admin.db.delete(domainEventOutbox).where(eq(domainEventOutbox.tenantId, tenantId))
  await admin.db.delete(formResponses).where(eq(formResponses.tenantId, tenantId))
  await setLocking(null)
  await admin.db.insert(formResponses).values({
    id: responseId,
    tenantId,
    templateId,
    templateVersionId: versionId,
    status: 'submitted',
    submittedAt: new Date(),
    submittedBy: user.member,
    data: { note: 'signed text' },
  })
})
afterAll(async () => {
  await admin.db.delete(formResponses).where(eq(formResponses.tenantId, tenantId))
  await admin.db.delete(attachments).where(eq(attachments.tenantId, tenantId))
  await admin.db
    .delete(storageObjectDeletionOutbox)
    .where(eq(storageObjectDeletionOutbox.tenantId, tenantId))
  await admin.db.delete(tenants).where(eq(tenants.id, tenantId))
  await admin.db.delete(users).where(eq(users.id, user.id))
  await app.sql.end()
  await admin.sql.end()
})

const setLocking = (locking: Record<string, unknown> | null) =>
  admin.db
    .update(formTemplates)
    .set({ recordConfig: locking ? { locking } : null })
    .where(eq(formTemplates.id, templateId))
const response = async () =>
  (await admin.db.select().from(formResponses).where(eq(formResponses.id, responseId)))[0]!
const statusEvents = async () =>
  (
    await admin.db
      .select()
      .from(domainEventOutbox)
      .where(
        and(
          eq(domainEventOutbox.tenantId, tenantId),
          eq(domainEventOutbox.eventType, 'form.status_changed'),
        ),
      )
  ).length
const advance = () => advanceWorkflowStep({ responseId, currentStepKey: 'approve' })
const edit = (value: string, base: string) =>
  saveAppRecordEdits(auth.context!, responseId, [{ fieldId: 'note', value, base }] as never)

it('completes the last step once, and only a reopen changes it afterwards', async () => {
  expect(await advance()).toMatchObject({ ok: true, closed: true })
  const closed = await response()
  expect(closed.status).toBe('closed')

  expect((await advance()).ok).toBe(false)
  expect(
    (await rejectWorkflowStep({ responseId, currentStepKey: 'approve', reason: 'again' })).ok,
  ).toBe(false)
  expect(await response()).toEqual(closed)
  expect(await statusEvents()).toBe(1)
})

it('keeps the answers of a closed record as they were signed', async () => {
  expect(await edit('before sign-off', 'signed text')).toMatchObject({ ok: true })
  await advance()
  expect(await edit('after sign-off', 'before sign-off')).toMatchObject({
    ok: false,
    reason: 'locked',
  })
  expect((await response()).data).toEqual({ note: 'before sign-off' })
})

it('locks the record when the app locks on sign-off, and only then', async () => {
  await setLocking({ enabled: true, trigger: 'manual' })
  await advance()
  expect((await response()).locked).toBe(false)

  await admin.db
    .update(formResponses)
    .set({ status: 'submitted', currentStep: null })
    .where(eq(formResponses.id, responseId))
  await setLocking({ enabled: true, trigger: 'on_signoff' })
  await advance()
  expect(await response()).toMatchObject({ locked: true, lockedByTenantUserId: user.member })
})

it('starts the sign-off again after a reopen', async () => {
  await advance()
  const [signature] = await admin.db
    .insert(attachments)
    .values({
      tenantId,
      kind: 'signature',
      r2Key: `t/${tenantId}/signature.png`,
      filename: 'signature.png',
      contentType: 'image/png',
      sizeBytes: 1,
    })
    .returning()
  await admin.db
    .update(formResponseSteps)
    .set({ signatureAttachmentId: signature!.id })
    .where(eq(formResponseSteps.responseId, responseId))

  const form = new FormData()
  form.set('responseId', responseId)
  await reopenResponse(form)

  expect(await response()).toMatchObject({
    status: 'in_progress',
    currentStep: null,
    workflowState: null,
  })
  expect(
    await admin.db
      .select()
      .from(formResponseSteps)
      .where(eq(formResponseSteps.responseId, responseId)),
  ).toEqual([])
  expect(
    await admin.db.select().from(attachments).where(eq(attachments.id, signature!.id)),
  ).toEqual([])
  expect(audit.inTransaction.mock.lastCall![2].metadata.clearedSteps).toMatchObject([
    { stepKey: 'approve', status: 'signed', signedByTenantUserId: user.member },
  ])
  expect(await edit('corrected', 'signed text')).toMatchObject({ ok: true })
})

async function sign(stepKey: string, sequence: number) {
  const [signature] = await admin.db
    .insert(attachments)
    .values({
      tenantId,
      kind: 'signature',
      r2Key: `t/${tenantId}/${randomUUID()}.png`,
      filename: 'signature.png',
      contentType: 'image/png',
      sizeBytes: 1,
    })
    .returning()
  await admin.db.insert(formResponseSteps).values({
    tenantId,
    responseId,
    stepKey,
    sequence,
    status: 'signed',
    signedAt: new Date(),
    signedByTenantUserId: user.member,
    signatureAttachmentId: signature!.id,
  })
}
const signedSteps = async () =>
  (
    await admin.db
      .select()
      .from(formResponseSteps)
      .where(eq(formResponseSteps.responseId, responseId))
  )
    .map((step) => step.stepKey)
    .sort()

it('records who had signed when a status button reopens the record', async () => {
  await advance()
  await createFormFlowAdapter(auth.context!, responseId).handleExtraAction!(
    { action: 'change_status', to: 'in_review' } as never,
    {} as never,
  )
  expect(await signedSteps()).toEqual([])
  expect(audit.inTransaction.mock.lastCall![2]).toMatchObject({
    entityId: responseId,
    metadata: { clearedSteps: [{ stepKey: 'approve', signedByTenantUserId: user.member }] },
  })
})

it('asks for a new signature when an answer changes before the record is closed', async () => {
  await sign('approve', 0)
  // Saving the same answer again changes nothing that was signed.
  await edit('signed text', 'signed text')
  expect(await signedSteps()).toEqual(['approve'])

  expect(await edit('rewritten', 'signed text')).toMatchObject({ ok: true })
  expect(await signedSteps()).toEqual([])
  expect((await response()).currentStep).toBe('approve')
  expect(audit.inTransaction.mock.lastCall![2].metadata.clearedSteps).toMatchObject([
    { stepKey: 'approve', signedByTenantUserId: user.member },
  ])
})

it('keeps a signature that never covered the section being filled in', async () => {
  const [worker] = schema.workflow.steps
  const twoSteps = {
    ...schema,
    sections: [
      { ...schema.sections[0]!, step: 'worker' },
      {
        id: 'review',
        title: { en: 'Review' },
        step: 'supervisor',
        fields: [{ id: 'finding', type: 'text', label: { en: 'Finding' } }],
      },
    ],
    workflow: {
      steps: [
        { ...worker!, key: 'worker' },
        { ...worker!, key: 'supervisor' },
      ],
    },
  } as unknown as FormSchemaV1
  const twoStepVersion = randomUUID()
  await admin.db
    .insert(formTemplateVersions)
    .values({ id: twoStepVersion, tenantId, templateId, version: 2, schema: twoSteps })
  await admin.db
    .update(formResponses)
    .set({ templateVersionId: twoStepVersion, currentStep: 'supervisor' })
    .where(eq(formResponses.id, responseId))
  await sign('worker', 0)
  await sign('supervisor', 1)

  const fill = (fieldId: string, value: string, base: unknown) =>
    saveAppRecordEdits(auth.context!, responseId, [{ fieldId, value, base }] as never)
  expect(await fill('finding', 'fine', null)).toMatchObject({ ok: true })
  expect(await signedSteps()).toEqual(['worker'])
  await sign('supervisor', 1)
  await fill('note', 'rewritten', 'signed text')
  expect(await signedSteps()).toEqual([])
})

it('accepts only active people and locations of the right level in an edit or on finalize', async () => {
  const [active, left] = await admin.db
    .insert(people)
    .values([
      { tenantId, firstName: 'Ann', lastName: 'Active' },
      { tenantId, firstName: 'Lee', lastName: 'Left', status: 'terminated' },
    ])
    .returning()
  const [project] = await admin.db
    .insert(orgUnits)
    .values({ tenantId, name: 'Project', level: 'project' })
    .returning()
  const set = (fieldId: string, value: string, base: string | null = null) =>
    saveAppRecordEdits(auth.context!, responseId, [{ fieldId, value, base }] as never)
  await admin.db
    .update(formResponses)
    .set({ data: { lead: null, site: null } })
    .where(eq(formResponses.id, responseId))
  expect(await set('lead', left!.id)).toMatchObject({
    ok: false,
    error: expect.stringContaining('not active'),
  })
  expect(await set('site', project!.id)).toMatchObject({ ok: false })
  expect(await set('lead', active!.id)).toMatchObject({ ok: true })

  // Someone who leaves later does not block changes to other answers.
  await admin.db
    .update(formResponses)
    .set({ data: { note: 'a', lead: left!.id } })
    .where(eq(formResponses.id, responseId))
  expect(await edit('b', 'a')).toMatchObject({ ok: true })

  await admin.db
    .update(formResponses)
    .set({ status: 'draft', submittedAt: null })
    .where(eq(formResponses.id, responseId))
  const form = new FormData()
  form.set('responseId', responseId)
  await expect(finalizeResponse(form)).rejects.toThrow('NEXT_REDIRECT')
  expect((await response()).status).toBe('draft')

  // Submitted before that person left, then reopened: it can be finalized again.
  await admin.db
    .update(formResponses)
    .set({ submittedAt: new Date() })
    .where(eq(formResponses.id, responseId))
  await finalizeResponse(form)
  expect((await response()).status).toBe('submitted')
})

it('keeps the non-compliant flag of a flow when an answer is edited', async () => {
  await admin.db
    .update(formResponses)
    .set({ complianceStatus: 'non_compliant' })
    .where(eq(formResponses.id, responseId))
  expect(await edit('corrected typo', 'signed text')).toMatchObject({ ok: true })
  expect((await response()).complianceStatus).toBe('non_compliant')
})

it('lets a lock role lock and unlock only records it may see', async () => {
  const [role] = await admin.db
    .insert(roles)
    .values({ tenantId, key: 'locker', name: 'Locker', permissions: [] })
    .returning()
  await admin.db.insert(roleAssignments).values({
    tenantId,
    tenantUserId: user.member,
    roleId: role!.id,
    scope: { type: 'self' },
  })
  await setLocking({ enabled: true, lockRoles: ['locker'], unlockRoles: ['locker'] })
  const form = new FormData()
  form.set('responseId', responseId)
  const own = auth.context!
  const as = (...permissions: string[]) => {
    auth.context = { ...own, permissions: new Set(['forms.response.create', ...permissions]) }
  }
  const set = (values: Partial<typeof formResponses.$inferInsert>) =>
    admin.db.update(formResponses).set(values).where(eq(formResponses.id, responseId))
  try {
    await set({ submittedBy: null })
    as()
    await lockResponse(form)
    expect((await response()).locked).toBe(false)
    as('forms.response.read.all')
    await lockResponse(form)
    expect((await response()).locked).toBe(true)

    as()
    await unlockResponse(form)
    await reopenResponse(form)
    expect((await response()).locked).toBe(true)
    await set({ submittedBy: user.member })
    await unlockResponse(form)
    expect((await response()).locked).toBe(false)
  } finally {
    auth.context = own
  }
})

it('does not let a sign-off close a record that was never submitted', async () => {
  const set = (values: Partial<typeof formResponses.$inferInsert>) =>
    admin.db.update(formResponses).set(values).where(eq(formResponses.id, responseId))
  await set({ status: 'in_progress', submittedAt: null, currentStep: null })
  const refused = { ok: false, error: 'Finalize this record before signing it off' }
  expect(await advance()).toEqual(refused)
  expect(await rejectWorkflowStep({ responseId, currentStepKey: 'approve', reason: 'no' })).toEqual(
    refused,
  )
  expect((await response()).status).toBe('in_progress')
  // A flow can move a record to review without a submit.
  await set({ status: 'in_review' })
  expect(await advance()).toMatchObject({ ok: true, closed: true })
})

it('records the person of the account that signs, whatever the request says', async () => {
  const [own, colleague] = await admin.db
    .insert(people)
    .values([
      { tenantId, firstName: 'Own', lastName: 'Person' },
      { tenantId, firstName: 'Col', lastName: 'League' },
    ])
    .returning()
  auth.context = { ...auth.context!, personId: own!.id }
  const signed = await signWorkflowStep({
    responseId,
    stepKey: 'approve',
    signatureDataUrl: 'data:image/png;base64,AA==',
    personId: colleague!.id,
  } as never)
  expect(signed).toEqual({ ok: true })
  const [step] = await admin.db
    .select()
    .from(formResponseSteps)
    .where(eq(formResponseSteps.responseId, responseId))
  expect(step).toMatchObject({ signedByPersonId: own!.id, signedByTenantUserId: user.member })
})

it('attributes super-admin workflow writes to no tenant user', async () => {
  await setLocking({ enabled: true, trigger: 'on_signoff' })
  const own = auth.context!
  auth.context = {
    ...own,
    membership: { id: 'super-admin', displayName: 'Super Admin' },
    isSuperAdmin: true,
    permissions: new Set(['*']),
  } as RequestContext
  try {
    expect(
      await signWorkflowStep({
        responseId,
        stepKey: 'approve',
        signatureDataUrl: 'data:image/png;base64,AA==',
      }),
    ).toEqual({ ok: true })
    const [signed] = await admin.db
      .select()
      .from(formResponseSteps)
      .where(eq(formResponseSteps.responseId, responseId))
    expect(signed?.signedByTenantUserId).toBeNull()
    expect(await advance()).toMatchObject({ ok: true, closed: true })
    const closed = await response()
    expect(closed).toMatchObject({ locked: true, lockedByTenantUserId: null })
    expect(closed.workflowState).toMatchObject({ lastActionByTenantUserId: null })
  } finally {
    auth.context = own
  }
})

it('records super-admin workflow rejections without a tenant user', async () => {
  const own = auth.context!
  auth.context = {
    ...own,
    membership: { id: 'super-admin', displayName: 'Super Admin' },
    isSuperAdmin: true,
    permissions: new Set(['*']),
  } as RequestContext
  try {
    expect(
      await rejectWorkflowStep({ responseId, currentStepKey: 'approve', reason: 'not ready' }),
    ).toMatchObject({ ok: true })
    const [step] = await admin.db
      .select()
      .from(formResponseSteps)
      .where(eq(formResponseSteps.responseId, responseId))
    expect(step?.rejectedByTenantUserId).toBeNull()
  } finally {
    auth.context = own
  }
})
