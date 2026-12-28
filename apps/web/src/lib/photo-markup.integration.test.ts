import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import type { RequestContext } from '@beaconhs/tenant'

const mocks = vi.hoisted(() => ({ context: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', () => ({ redirect: vi.fn(), unstable_rethrow: vi.fn() }))
vi.mock('@/lib/auth', () => ({ requireRequestContext: mocks.context }))

import { eq } from 'drizzle-orm'
import { createClient, withTenant } from '@beaconhs/db'
import {
  attachments,
  caPhotos,
  correctiveActions,
  equipmentInspectionRecordCriteria,
  equipmentInspectionRecords,
  hazidAssessmentPhotos,
  hazidAssessments,
  hazidAssessmentSignatures,
  storageObjectDeletionOutbox,
  tenants,
  users,
} from '@beaconhs/db/schema'
import { updateCaPhoto } from '@/app/(app)/corrective-actions/_actions'
import { updateCriterionPhoto } from '@/app/(app)/equipment/inspections/_actions'
import { updatePhoto } from '@/app/(app)/hazard-assessments/_actions'

const url = process.env.DATABASE_URL
const adminUrl = process.env.SUPERADMIN_DATABASE_URL
for (const value of [url, adminUrl]) {
  if (!value || !['localhost', '127.0.0.1'].includes(new URL(value).hostname))
    throw new Error('Photo markup tests require an isolated localhost database')
}
const app = createClient({ url, max: 2 })
const admin = createClient({ url: adminUrl, max: 2 })
const tenantId = randomUUID()
const userId = randomUUID()
const caId = randomUUID()
const recordId = randomUUID()
const assessmentId = randomUUID()
const now = new Date()
const db: RequestContext['db'] = (run) => withTenant(app.db, tenantId, run)
const note = [
  {
    type: 'arrow' as const,
    from: [1, 1] as [number, number],
    to: [9, 9] as [number, number],
    color: '#ff0000',
    width: 4,
  },
]
const edits = { caption: 'Seen', annotations: note }
const shared = { ok: false, error: expect.stringContaining('Another record uses this photo') }

async function photo() {
  const id = randomUUID()
  await admin.db.insert(attachments).values({
    id,
    tenantId,
    uploadedBy: userId,
    kind: 'image',
    r2Key: `t/${tenantId}/${id}`,
    contentType: 'image/png',
    sizeBytes: 1,
    filename: 'photo.png',
  })
  return id
}
const load = async (id: string) =>
  (await admin.db.select().from(attachments).where(eq(attachments.id, id)))[0]!

async function onCorrectiveAction(attachmentId: string) {
  const id = randomUUID()
  await admin.db.insert(caPhotos).values({ id, tenantId, caId, attachmentId })
  return id
}
async function onCriterion(attachmentId: string) {
  const id = randomUUID()
  await admin.db.insert(equipmentInspectionRecordCriteria).values({
    id,
    tenantId,
    recordId,
    questionTextSnapshot: 'Brakes?',
    sequence: 0,
    photoAttachmentIds: [attachmentId],
  })
  return id
}
async function onAssessment(attachmentId: string) {
  const id = randomUUID()
  await admin.db.insert(hazidAssessmentPhotos).values({ id, tenantId, assessmentId, attachmentId })
  return id
}

beforeAll(async () => {
  await admin.db.insert(tenants).values({ id: tenantId, slug: tenantId, name: 'Photos' })
  await admin.db.insert(users).values({ id: userId, name: 'U', email: `${userId}@example.test` })
  await admin.db
    .insert(correctiveActions)
    .values({ id: caId, tenantId, reference: 'CA-1', title: 'Fix' })
  await admin.db
    .insert(equipmentInspectionRecords)
    .values({
      id: recordId,
      tenantId,
      reference: 'EQI-1',
      occurredAt: now,
      isRental: true,
      equipmentNameSnapshot: 'Lift',
    })
  await admin.db
    .insert(hazidAssessments)
    .values({ id: assessmentId, tenantId, reference: 'HAZ-1', occurredAt: now })
})
beforeEach(() =>
  mocks.context.mockResolvedValue({
    tenantId,
    userId,
    membership: null,
    personId: null,
    isSuperAdmin: true,
    permissions: new Set(['*']),
    scopes: [{ type: 'tenant' }],
    timezone: 'UTC',
    locale: 'en',
    db,
  }),
)
afterAll(async () => {
  await db(async (tx) => {
    await tx.delete(attachments)
    await tx.delete(storageObjectDeletionOutbox)
  })
  await admin.db.delete(tenants).where(eq(tenants.id, tenantId))
  await admin.db.delete(users).where(eq(users.id, userId))
  await app.sql.end()
  await admin.sql.end()
})

it('marks up a photo only its own record uses', async () => {
  const [a, b, c] = [await photo(), await photo(), await photo()]
  expect(await updateCaPhoto(caId, await onCorrectiveAction(a), edits)).toEqual({ ok: true })
  expect(await updateCriterionPhoto(recordId, await onCriterion(b), b, edits)).toEqual({ ok: true })
  expect(await updatePhoto(assessmentId, await onAssessment(c), edits)).toEqual({ ok: true })
  for (const id of [a, b, c]) expect((await load(id)).annotations).toEqual(note)
  expect((await load(b)).caption).toBe('Seen')
})

it('never changes the markup another record shows', async () => {
  const file = await photo()
  const ca = await onCorrectiveAction(file)
  const criterion = await onCriterion(file)
  const hazard = await onAssessment(file)
  expect(await updateCaPhoto(caId, ca, edits)).toEqual(shared)
  expect(await updateCriterionPhoto(recordId, criterion, file, edits)).toEqual(shared)
  expect(await updatePhoto(assessmentId, hazard, edits)).toEqual(shared)
  expect(await load(file)).toMatchObject({ annotations: null, caption: null })

  // The caption belongs to this record's own link, so it can still change.
  expect(await updateCaPhoto(caId, ca, { caption: 'Mine', annotations: [] })).toEqual({ ok: true })
})

it('clears hazard assessment signatures when only the markup changes', async () => {
  const photoId = await onAssessment(await photo())
  await updatePhoto(assessmentId, photoId, edits)
  await admin.db.insert(hazidAssessmentSignatures).values({
    tenantId,
    assessmentId,
    signatureType: 'internal',
    signerName: 'Worker',
    signedAt: now,
    revision: await revision(),
  })
  const signed = await revision()
  await updatePhoto(assessmentId, photoId, edits)
  expect(await revision()).toBe(signed)
  await updatePhoto(assessmentId, photoId, { ...edits, annotations: [] })
  expect(await revision()).toBe(signed + 1)
})
async function revision() {
  const [row] = await admin.db
    .select({ revision: hazidAssessments.signingRevision })
    .from(hazidAssessments)
    .where(eq(hazidAssessments.id, assessmentId))
  return row!.revision
}
