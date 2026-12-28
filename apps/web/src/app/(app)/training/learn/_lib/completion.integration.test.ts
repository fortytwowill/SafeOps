import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import type { RequestContext } from '@beaconhs/tenant'

const mocks = vi.hoisted(() => ({ context: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/auth', () => ({ requireRequestContext: mocks.context }))

import { and, eq } from 'drizzle-orm'
import { createClient, withTenant } from '@beaconhs/db'
import {
  attachments,
  people,
  storageObjectDeletionOutbox,
  tenants,
  trainingCourseModules,
  trainingCourses,
  trainingEnrollments,
  trainingLessonProgress,
  trainingLessons,
  trainingRecords,
  users,
} from '@beaconhs/db/schema'
import { markLessonComplete } from '../_actions'
import { recomputeEnrollmentCompletion } from './completion'

const url = process.env.DATABASE_URL
const adminUrl = process.env.SUPERADMIN_DATABASE_URL
for (const value of [url, adminUrl]) {
  if (!value || !['localhost', '127.0.0.1'].includes(new URL(value).hostname))
    throw new Error('Course completion tests require an isolated localhost database')
}
const app = createClient({ url, max: 2 })
const admin = createClient({ url: adminUrl, max: 2 })
const [tenantId, userId, personId] = [randomUUID(), randomUUID(), randomUUID()]
const db: RequestContext['db'] = (run) => withTenant(app.db, tenantId, run)
const only = <T>(rows: T[]): T => rows[0]!

/** A course the learner is enrolled in, with one lesson to read and an optional practical. */
async function enrolled(course: Partial<typeof trainingCourses.$inferInsert>) {
  const courseId = randomUUID()
  await admin.db.insert(trainingCourses).values({
    id: courseId,
    tenantId,
    code: courseId.slice(0, 8),
    name: 'Course',
    deliveryType: 'self_paced',
    ...course,
  })
  const moduleId = only(
    await admin.db
      .insert(trainingCourseModules)
      .values({ tenantId, courseId, title: 'Module' })
      .returning(),
  ).id
  const lesson = async (kind: 'rich' | 'practical', isRequired: boolean) =>
    only(
      await admin.db
        .insert(trainingLessons)
        .values({
          tenantId,
          courseId,
          moduleId,
          kind,
          title: kind,
          isRequired,
          completionRule: kind === 'practical' ? 'evaluator' : 'view',
        })
        .returning(),
    ).id
  const readId = await lesson('rich', true)
  const practicalId = await lesson('practical', false)
  const enrollmentId = only(
    await admin.db
      .insert(trainingEnrollments)
      .values({ tenantId, courseId, personId, status: 'in_progress' })
      .returning(),
  ).id
  return { courseId, readId, practicalId, enrollmentId }
}
const records = (courseId: string) =>
  admin.db
    .select()
    .from(trainingRecords)
    .where(and(eq(trainingRecords.tenantId, tenantId), eq(trainingRecords.courseId, courseId)))
const status = async (id: string) =>
  only(await admin.db.select().from(trainingEnrollments).where(eq(trainingEnrollments.id, id)))
    .status

beforeAll(async () => {
  await admin.db.insert(tenants).values({ id: tenantId, slug: tenantId, name: 'Completion' })
  await admin.db.insert(users).values({ id: userId, name: 'U', email: `${userId}@example.test` })
  await admin.db
    .insert(people)
    .values({ id: personId, tenantId, userId, firstName: 'A', lastName: 'B' })
  mocks.context.mockResolvedValue({
    tenantId,
    userId,
    personId,
    membership: null,
    isSuperAdmin: false,
    permissions: new Set(['training.read.self']),
    scopes: [],
    timezone: 'America/Toronto',
    locale: 'en',
    db,
  })
})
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

it('issues the record when the learner finishes an ordinary self-paced course', async () => {
  const course = await enrolled({})
  await markLessonComplete(course.enrollmentId, course.readId)
  expect(await status(course.enrollmentId)).toBe('completed')
  expect(await records(course.courseId)).toHaveLength(1)
})

it.each([{ requiresEvaluator: true }, { deliveryType: 'on_the_job' as const }])(
  'waits for a signed evaluation before it issues the record: %o',
  async (settings) => {
    const course = await enrolled(settings)
    await markLessonComplete(course.enrollmentId, course.readId)
    expect(await status(course.enrollmentId)).toBe('in_progress')
    expect(await records(course.courseId)).toHaveLength(0)

    // What the evaluation grid stores when an evaluator signs the learner off.
    const signature = only(
      await admin.db
        .insert(attachments)
        .values({
          tenantId,
          kind: 'signature',
          r2Key: `t/${tenantId}/${randomUUID()}`,
          contentType: 'image/png',
          sizeBytes: 1,
          filename: 'signature.png',
        })
        .returning(),
    )
    await admin.db.insert(trainingLessonProgress).values({
      tenantId,
      enrollmentId: course.enrollmentId,
      lessonId: course.practicalId,
      personId,
      status: 'completed',
      evaluationSignatureAttachmentId: signature.id,
    })
    const result = await db((tx) =>
      recomputeEnrollmentCompletion(tx, {
        tenantId,
        enrollmentId: course.enrollmentId,
        courseId: course.courseId,
        personId,
        timeZone: 'America/Toronto',
      }),
    )
    expect(result.newlyCompleted).toBe(true)
    expect(await status(course.enrollmentId)).toBe('completed')
    expect(await records(course.courseId)).toHaveLength(1)
  },
)
