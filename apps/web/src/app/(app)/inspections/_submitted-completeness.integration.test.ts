import { randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { createClient, withTenant } from '@beaconhs/db'
import {
  attachments,
  inspectionRecordCriteria,
  inspectionRecords,
  inspectionTypes,
  people,
  storageObjectDeletionOutbox,
  tenants,
  users,
} from '@beaconhs/db/schema'
import type { RequestContext } from '@beaconhs/tenant'

vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
import { criterionFieldId } from '@/components/inspection/criterion-fields'
import { reconcileSubmittedInspectionInTx } from './_lib'
import { inspectionRecordSaver } from './_record-edits'

for (const url of [process.env.DATABASE_URL, process.env.SUPERADMIN_DATABASE_URL]) {
  if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname))
    throw new Error('This test requires an isolated localhost database')
}
const app = createClient({ url: process.env.DATABASE_URL })
const admin = createClient({ url: process.env.SUPERADMIN_DATABASE_URL })
const tenantId = randomUUID()
const userId = randomUUID()
const foreman = randomUUID()
const ctx = {
  tenantId,
  userId,
  membership: null,
  personId: null,
  isSuperAdmin: true,
  permissions: new Set(['*']),
  scopes: [],
  timezone: 'UTC',
  locale: 'en',
  defaultLocale: 'en',
  db: (run: Parameters<RequestContext['db']>[0]) => withTenant(app.db, tenantId, run),
} as unknown as RequestContext

beforeAll(async () => {
  await admin.db.insert(tenants).values({ id: tenantId, slug: tenantId, name: 'Inspections' })
  await admin.db.insert(users).values({ id: userId, name: 'U', email: `${userId}@example.com` })
  await admin.db
    .insert(people)
    .values({ id: foreman, tenantId, firstName: 'Fay', lastName: 'Foreman' })
})
afterAll(async () => {
  // Deleting a file queues its stored object for removal, which needs the tenant's scope.
  await withTenant(app.db, tenantId, async (tx) => {
    await tx.delete(inspectionRecords)
    await tx.delete(attachments)
    await tx.delete(storageObjectDeletionOutbox)
  })
  await admin.db.delete(tenants).where(eq(tenants.id, tenantId))
  await admin.db.delete(users).where(eq(users.id, userId))
  await Promise.all([app.sql.end(), admin.sql.end()])
})

let count = 0
async function submitted(type: { requiresForeman?: boolean; requiresCustomerSignature?: boolean }) {
  const [t] = await admin.db
    .insert(inspectionTypes)
    .values({ tenantId, name: `Type ${++count}`, ...type })
    .returning()
  const [signature] = await admin.db
    .insert(attachments)
    .values({
      tenantId,
      kind: 'signature',
      r2Key: `t/${tenantId}/${randomUUID()}`,
      filename: 's.png',
      contentType: 'image/png',
      sizeBytes: 1,
    })
    .returning()
  const [record] = await admin.db
    .insert(inspectionRecords)
    .values({
      tenantId,
      reference: `INS-${count}`,
      typeId: t!.id,
      occurredAt: new Date(),
      status: 'submitted',
      foremanPersonIds: [foreman],
      customerSignatureAttachmentId: signature!.id,
      customerSignerName: 'Customer',
      customerSignedAt: new Date(),
    })
    .returning()
  const [row] = await admin.db
    .insert(inspectionRecordCriteria)
    .values({
      tenantId,
      recordId: record!.id,
      questionTextSnapshot: 'Guard rails',
      responseType: 'pass_fail_na',
      answer: 'pass',
      sequence: 0,
    })
    .returning()
  const now = async () =>
    (
      await admin.db.select().from(inspectionRecords).where(eq(inspectionRecords.id, record!.id))
    )[0]!
  const changeAnswer = () =>
    inspectionRecordSaver(ctx, record!.id, [
      { fieldId: criterionFieldId(row!.id, 'answer'), value: 'n_a', base: 'pass' },
    ])
  return { record: record!, rowId: row!.id, now, changeAnswer }
}

it('returns a submitted inspection to in progress when its required foreman is removed', async () => {
  const removeForeman = (id: string) =>
    inspectionRecordSaver(ctx, id, [{ fieldId: 'foremanPersonIds', value: [], base: [foreman] }])
  const needed = await submitted({ requiresForeman: true })
  expect(await removeForeman(needed.record.id)).toMatchObject({ rejected: [] })
  expect((await needed.now()).status).toBe('in_progress')

  const optional = await submitted({})
  await removeForeman(optional.record.id)
  expect((await optional.now()).status).toBe('submitted')
})

it('returns a submitted inspection to in progress without its required signature', async () => {
  const { record, now } = await submitted({ requiresCustomerSignature: true })
  const reconcile = (customerSignatureAttachmentId: string | null) =>
    ctx.db((tx) =>
      reconcileSubmittedInspectionInTx(tx, ctx, { ...record, customerSignatureAttachmentId }),
    )
  expect(await reconcile(record.customerSignatureAttachmentId)).toBe(false)
  expect(await reconcile(null)).toBe(true)
  expect((await now()).status).toBe('in_progress')
})

it('drops the customer signature when an answer changes after signing', async () => {
  const needed = await submitted({ requiresCustomerSignature: true })
  expect(await needed.changeAnswer()).toMatchObject({ rejected: [] })
  expect(await needed.now()).toMatchObject({
    customerSignatureAttachmentId: null,
    customerSignerName: null,
    customerSignedAt: null,
    status: 'in_progress',
  })

  const optional = await submitted({})
  await optional.changeAnswer()
  expect(await optional.now()).toMatchObject({
    customerSignatureAttachmentId: null,
    status: 'submitted',
  })
})

it('keeps the customer signature when only the follow-up of a finding changes', async () => {
  const { record, rowId, now } = await submitted({ requiresCustomerSignature: true })
  await admin.db
    .update(inspectionRecordCriteria)
    .set({
      answer: 'fail',
      severity: 'low',
      nonComplianceDescription: 'Loose',
      actionTaken: 'Fixed',
    })
    .where(eq(inspectionRecordCriteria.id, rowId))
  const none = { assignedToPersonId: '', assignedDueDate: '' }
  const saved = await inspectionRecordSaver(ctx, record.id, [
    {
      fieldId: criterionFieldId(rowId, 'assignment'),
      value: { assignedToPersonId: foreman, assignedDueDate: '2030-01-01' },
      base: none,
    },
    { fieldId: criterionFieldId(rowId, 'correctedOn'), value: '2026-01-01', base: '' },
  ])
  expect(saved).toMatchObject({ rejected: [] })
  expect(await now()).toMatchObject({
    customerSignatureAttachmentId: record.customerSignatureAttachmentId,
    status: 'submitted',
  })
})
