import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import type { RequestContext } from '@beaconhs/tenant'

const auth = vi.hoisted(() => ({ context: null as RequestContext | null }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/auth', () => ({ requireRequestContext: async () => auth.context }))
vi.mock('@/lib/audit', () => ({ recordAudit: vi.fn(), recordAuditInTransaction: vi.fn() }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))

import { eq } from 'drizzle-orm'
import { createClient, withTenant } from '@beaconhs/db'
import {
  domainEventOutbox,
  formAutomations,
  flowGates,
  formResponses,
  formTemplates,
  formTemplateVersions,
  tenants,
  tenantUsers,
  users,
  type FormSchemaV1,
} from '@beaconhs/db/schema'
import type { ActionData } from '@beaconhs/forms-core'
import { recordAudit } from '@/lib/audit'
import { resumeFlowGateNow } from '@/lib/flows/resume-flow-gate'
import { runRecordAction } from './_record-action-actions'

const url = process.env.DATABASE_URL
const adminUrl = process.env.SUPERADMIN_DATABASE_URL
for (const value of [url, adminUrl]) {
  if (!value || !['localhost', '127.0.0.1'].includes(new URL(value).hostname)) {
    throw new Error('Record action tests require an isolated localhost database')
  }
}
const app = createClient({ url, max: 2 })
const admin = createClient({ url: adminUrl, max: 2 })
const tenantId = randomUUID()
const user = { id: randomUUID(), member: randomUUID() }
const templateId = randomUUID()
const versionId = randomUUID()
const responseId = randomUUID()
const flowId = randomUUID()
const schema = {
  schemaVersion: 1,
  title: { en: 'Permit' },
  sections: [
    {
      id: 'main',
      title: { en: 'Main' },
      fields: [{ id: 'note', type: 'text', label: { en: 'Note' } }],
    },
  ],
  workflow: { steps: [] },
} as unknown as FormSchemaV1

beforeAll(async () => {
  const db = admin.db
  await db.insert(tenants).values({ id: tenantId, slug: tenantId, name: 'Buttons' })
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
    permissions: new Set(['forms.response.create']),
    scopes: [{ type: 'self' }],
    db: (run) => withTenant(app.db, tenantId, run),
  } as RequestContext
})
beforeEach(async () => {
  await admin.db.delete(flowGates).where(eq(flowGates.tenantId, tenantId))
  await admin.db.delete(formAutomations).where(eq(formAutomations.tenantId, tenantId))
  await admin.db.delete(formResponses).where(eq(formResponses.tenantId, tenantId))
})
afterAll(async () => {
  await admin.db.delete(tenants).where(eq(tenants.id, tenantId))
  await admin.db.delete(users).where(eq(users.id, user.id))
  await app.sql.end()
  await admin.sql.end()
})

async function press(
  action: ActionData,
  record: Partial<typeof formResponses.$inferInsert>,
  behindApproval = false,
) {
  const at = { x: 0, y: 0 }
  const gate = {
    title: 'Approve',
    assignee: { type: 'user', userId: user.id },
  }
  await admin.db.insert(formAutomations).values({
    id: flowId,
    tenantId,
    templateId,
    graph: {
      schemaVersion: 1,
      nodes: [
        {
          id: 'button',
          position: at,
          data: { kind: 'trigger', trigger: { trigger: 'manual', buttonId: 'b', label: 'Go' } },
        },
        ...(behindApproval ? [{ id: 'gate', position: at, data: { kind: 'gate', gate } }] : []),
        { id: 'step', position: at, data: { kind: 'action', action } },
      ],
      edges: behindApproval
        ? [
            { id: 'e1', source: 'button', target: 'gate' },
            { id: 'e2', source: 'gate', target: 'step', sourceHandle: 'approve' },
          ]
        : [{ id: 'e1', source: 'button', target: 'step' }],
    } as never,
  })
  await admin.db.insert(formResponses).values({
    id: responseId,
    tenantId,
    templateId,
    templateVersionId: versionId,
    status: 'submitted',
    submittedBy: user.member,
    data: { note: 'original' },
    ...record,
  })
  const result = await runRecordAction({ responseId, flowId, buttonId: 'b' })
  const [row] = await admin.db.select().from(formResponses).where(eq(formResponses.id, responseId))
  return { ok: result.ok, status: row!.status, note: row!.data.note }
}

const setNote = {
  action: 'set_field',
  field: 'note',
  value: { kind: 'literal', value: 'changed' },
} as unknown as ActionData
const toReview = { action: 'change_status', to: 'in_review' } as ActionData

it('runs a button that changes an open record', async () => {
  expect(await press(toReview, {})).toMatchObject({ ok: true, status: 'in_review' })
})

it.each([
  ['sets a field', setNote],
  ['changes the status', toReview],
])('refuses a button that %s of a locked record', async (_name, action) => {
  expect(await press(action, { locked: true })).toEqual({
    ok: false,
    status: 'submitted',
    note: 'original',
  })
})

it('refuses it as well when the change waits behind an approval', async () => {
  expect((await press(setNote, { locked: true }, true)).ok).toBe(false)
})

it('lets a button reopen a closed record, but not rewrite it', async () => {
  expect((await press(setNote, { status: 'closed' })).ok).toBe(false)
  await admin.db.delete(formAutomations).where(eq(formAutomations.tenantId, tenantId))
  await admin.db.delete(formResponses).where(eq(formResponses.tenantId, tenantId))
  expect(await press(toReview, { status: 'closed' })).toMatchObject({
    ok: true,
    status: 'in_review',
  })
})

it('still runs a button that leaves a locked record as it is', async () => {
  expect(await press({ action: 'duplicate_record' } as ActionData, { locked: true })).toMatchObject(
    { ok: true, note: 'original' },
  )
})

async function approve() {
  const [gate] = await admin.db
    .update(flowGates)
    .set({ status: 'approved' })
    .where(eq(flowGates.subjectId, responseId))
    .returning()
  const eventId = randomUUID()
  await admin.db.insert(domainEventOutbox).values({
    id: eventId,
    tenantId,
    eventType: 'flow.gate.decided',
    subjectId: gate!.id,
    dedupKey: eventId,
    payload: {},
  })
  await resumeFlowGateNow(auth.context!, gate!.id, 'approve', eventId)
  const [row] = await admin.db.select().from(formResponses).where(eq(formResponses.id, responseId))
  return { status: row!.status, note: row!.data.note }
}

it.each([
  ['locked', { locked: true }],
  ['closed', { status: 'closed' as const }],
])('stops an approved step when the record was %s while it waited', async (_name, change) => {
  expect((await press(setNote, {}, true)).ok).toBe(true)
  await admin.db.update(formResponses).set(change).where(eq(formResponses.id, responseId))
  expect((await approve()).note).toBe('original')
  expect(vi.mocked(recordAudit).mock.lastCall![1].summary).toContain('branch stopped')
})

it('runs the approved step on a record that is still open', async () => {
  await press(setNote, {}, true)
  expect((await approve()).note).toBe('changed')
})
