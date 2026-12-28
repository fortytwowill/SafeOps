import { randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { createClient, withTenant } from '@beaconhs/db'
import {
  attachments,
  people,
  storageObjectDeletionOutbox,
  tenants,
  trainingCourses,
  trainingRecordFiles,
  trainingRecords,
  trainingSkillAssignmentFiles,
  trainingSkillAssignments,
  trainingSkillAuthorities,
  trainingSkillTypes,
  users,
} from '@beaconhs/db/schema'
import type { RequestContext } from '@beaconhs/tenant'

const mocks = vi.hoisted(() => ({ context: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/auth', () => ({ requireRequestContext: mocks.context }))
import { addTrainingRecordFile, deleteTrainingRecordFile } from '../records/_actions'
import { attachSkillFile, deleteSkillAssignmentFile } from '../skills/_actions'

for (const url of [process.env.DATABASE_URL, process.env.SUPERADMIN_DATABASE_URL]) {
  if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname))
    throw new Error('Revoked file tests require an isolated localhost database')
}
const app = createClient({ url: process.env.DATABASE_URL, max: 2 })
const admin = createClient({ url: process.env.SUPERADMIN_DATABASE_URL, max: 2 })
const tenantId = randomUUID()
const userId = randomUUID()
const db: RequestContext['db'] = (run) => withTenant(app.db, tenantId, run)
const recordId = randomUUID()
const assignmentId = randomUUID()

const upload = async () =>
  (
    await admin.db
      .insert(attachments)
      .values({
        tenantId,
        uploadedBy: userId,
        kind: 'document',
        r2Key: `t/${tenantId}/${randomUUID()}`,
        contentType: 'application/pdf',
        sizeBytes: 1,
        filename: 'proof.pdf',
      })
      .returning()
  )[0]!.id
const form = (values: Record<string, string>) => {
  const data = new FormData()
  for (const [name, value] of Object.entries(values)) data.set(name, value)
  return data
}

const KINDS = {
  'training record': {
    files: () =>
      admin.db.select().from(trainingRecordFiles).where(eq(trainingRecordFiles.recordId, recordId)),
    add: async () =>
      addTrainingRecordFile({
        recordId,
        attachmentId: await upload(),
        label: 'Proof',
        kind: 'evidence',
      }),
    remove: (id: string) => deleteTrainingRecordFile(form({ id, recordId })),
    revoke: () =>
      admin.db
        .update(trainingRecords)
        .set({ deletedAt: new Date() })
        .where(eq(trainingRecords.id, recordId)),
  },
  'skill ticket': {
    files: () =>
      admin.db
        .select()
        .from(trainingSkillAssignmentFiles)
        .where(eq(trainingSkillAssignmentFiles.skillAssignmentId, assignmentId)),
    add: async () =>
      attachSkillFile({
        recordId: assignmentId,
        attachmentId: await upload(),
        label: 'Proof',
        kind: 'evidence',
      }),
    remove: (id: string) => deleteSkillAssignmentFile(form({ id, assignmentId })),
    revoke: () =>
      admin.db
        .update(trainingSkillAssignments)
        .set({ deletedAt: new Date() })
        .where(eq(trainingSkillAssignments.id, assignmentId)),
  },
}

beforeAll(async () => {
  const [personId, courseId, authorityId, skillTypeId] = [1, 2, 3, 4].map(() => randomUUID()) as [
    string,
    string,
    string,
    string,
  ]
  await admin.db.insert(tenants).values({ id: tenantId, slug: tenantId, name: 'Revoked files' })
  await admin.db.insert(users).values({ id: userId, name: 'U', email: `${userId}@example.test` })
  await admin.db.insert(people).values({ id: personId, tenantId, firstName: 'A', lastName: 'B' })
  await admin.db
    .insert(trainingCourses)
    .values({ id: courseId, tenantId, code: 'C1', name: 'Course', deliveryType: 'classroom' })
  await admin.db.insert(trainingRecords).values({
    id: recordId,
    tenantId,
    personId,
    courseId,
    source: 'class',
    completedOn: '2026-01-01',
  })
  await admin.db.insert(trainingSkillAuthorities).values({ id: authorityId, tenantId, name: 'A' })
  await admin.db
    .insert(trainingSkillTypes)
    .values({ id: skillTypeId, tenantId, authorityId, name: 'Rigging' })
  await admin.db
    .insert(trainingSkillAssignments)
    .values({ id: assignmentId, tenantId, personId, skillTypeId, grantedOn: '2026-01-01' })
  mocks.context.mockResolvedValue({
    tenantId,
    userId,
    membership: null,
    isSuperAdmin: false,
    permissions: new Set(['training.record.create', 'training.course.manage', 'training.read.all']),
    scopes: [],
    locale: 'en',
    db,
  } as unknown as RequestContext)
})
afterAll(async () => {
  await db(async (tx) => {
    await tx.delete(attachments)
    await tx.delete(storageObjectDeletionOutbox)
  })
  await admin.db.delete(tenants).where(eq(tenants.id, tenantId))
  await admin.db.delete(users).where(eq(users.id, userId))
  await Promise.all([app.sql.end(), admin.sql.end()])
})

it.each(Object.entries(KINDS))('keeps the files of a revoked %s as they were', async (_n, kind) => {
  expect(await kind.add()).toEqual({ ok: true })
  expect(await kind.add()).toEqual({ ok: true })
  await kind.remove((await kind.files())[0]!.id)
  const [kept] = await kind.files()

  await kind.revoke()
  await expect(kind.remove(kept!.id)).rejects.toThrow('not found')
  expect(await kind.add()).toMatchObject({ ok: false })
  expect((await kind.files()).map((file) => file.id)).toEqual([kept!.id])
})
