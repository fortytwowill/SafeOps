import { randomUUID } from 'node:crypto'
import { eq, inArray } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { createClient, withTenant } from '@beaconhs/db'
import {
  people,
  tenants,
  trainingAssessmentTypeQuestions,
  trainingAssessmentTypes,
  trainingAssessments,
  trainingCourseModules,
  trainingCourses,
  trainingEnrollments,
  trainingLessonProgress,
  trainingLessons,
  users,
} from '@beaconhs/db/schema'
import type { RequestContext } from '@beaconhs/tenant'
import { markLessonComplete, startLesson, startLessonQuiz } from '../learn/_actions'
import {
  reviewAssessmentAttempt,
  startAssessmentAttempt,
  submitAssessmentAttempt,
} from './assessments'

vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/auth', () => ({ requireRequestContext: async () => ctx }))

for (const url of [process.env.DATABASE_URL, process.env.SUPERADMIN_DATABASE_URL]) {
  if (!url || !['localhost', '127.0.0.1', '::1', '[::1]'].includes(new URL(url).hostname))
    throw new Error('Assessment self-start tests require an isolated localhost database')
}
const app = createClient({ url: process.env.DATABASE_URL })
const admin = createClient({ url: process.env.SUPERADMIN_DATABASE_URL })
const tenantId = randomUUID()
const userId = randomUUID()
const personId = randomUUID()
const courseId = randomUUID()
const moduleId = randomUUID()
const lessonId = randomUUID()
const enrollmentId = randomUUID()
const quizTypeId = randomUUID()
const plainTypeId = randomUUID()

let ctx: RequestContext
const candidate = {
  tenantId,
  userId,
  personId,
  membership: null,
  isSuperAdmin: false,
  permissions: new Set(['training.read.self']),
  scopes: [],
  timezone: 'America/Toronto',
  locale: 'en',
  defaultLocale: 'en',
  enabledLocales: ['en'],
  localeOverride: null,
  db: (run: Parameters<RequestContext['db']>[0]) => withTenant(app.db, tenantId, run),
} as unknown as RequestContext
const proctor = { ...candidate, permissions: new Set(['training.record.create']) } as RequestContext

function form(typeId: string) {
  const data = new FormData()
  data.set('personId', personId)
  data.set('typeId', typeId)
  return data
}

function addAttempts(typeId: string, n: number, fields: { deletedAt?: Date; createdAt?: Date }) {
  return ctx.db((tx) =>
    tx.insert(trainingAssessments).values(
      Array.from({ length: n }, () => ({
        tenantId,
        typeId,
        personId,
        passingScore: 80,
        status: 'cancelled' as const,
        ...fields,
      })),
    ),
  )
}

async function passSelfStarted(typeId: string) {
  await expect(startAssessmentAttempt(form(typeId))).rejects.toThrow('NEXT_REDIRECT')
  const [attempt] = await ctx.db((tx) => tx.select().from(trainingAssessments))
  expect(await submitAssessmentAttempt(attempt!.id)).toEqual({ ok: true })
  const [done] = await ctx.db((tx) => tx.select().from(trainingAssessments))
  expect(done!.status).toBe('submitted')
  return done!.trainingRecordId
}

beforeAll(async () => {
  ctx = candidate
  await admin.db.insert(tenants).values({ id: tenantId, slug: tenantId, name: 'Self-start test' })
  await admin.db.insert(users).values({ id: userId, name: 'Cand', email: `${userId}@example.com` })
  await ctx.db(async (tx) => {
    await tx
      .insert(people)
      .values({ id: personId, tenantId, userId, firstName: 'Cand', lastName: 'Idate' })
    await tx.insert(trainingCourses).values({
      id: courseId,
      tenantId,
      code: 'SELF',
      name: 'Self-start course',
      deliveryType: 'self_paced',
    })
    for (const id of [quizTypeId, plainTypeId]) {
      await tx
        .insert(trainingAssessmentTypes)
        .values({ id, tenantId, name: `Test ${id}`, courseId, graded: false })
      await tx.insert(trainingAssessmentTypeQuestions).values({
        tenantId,
        typeId: id,
        prompt: 'Optional comment',
        kind: 'text',
        entityOrder: 1,
        mandatory: false,
      })
    }
    await tx
      .insert(trainingCourseModules)
      .values({ id: moduleId, tenantId, courseId, title: 'One' })
    await tx.insert(trainingLessons).values({
      id: lessonId,
      tenantId,
      courseId,
      moduleId,
      title: 'Quiz',
      kind: 'quiz',
      assessmentTypeId: quizTypeId,
    })
    await tx
      .insert(trainingEnrollments)
      .values({ id: enrollmentId, tenantId, courseId, personId, status: 'in_progress' })
  })
})

beforeEach(async () => {
  ctx = candidate
  await admin.db.delete(trainingAssessments).where(eq(trainingAssessments.tenantId, tenantId))
})

afterAll(async () => {
  await admin.db.delete(tenants).where(eq(tenants.id, tenantId))
  await admin.db.delete(users).where(eq(users.id, userId))
  await Promise.all([app.sql.end(), admin.sql.end()])
})

it('refuses a sixth start in a day, counting deleted attempts', async () => {
  await addAttempts(plainTypeId, 4, { deletedAt: new Date() })
  await expect(startAssessmentAttempt(form(plainTypeId))).rejects.toThrow('NEXT_REDIRECT')
  expect(await startAssessmentAttempt(form(plainTypeId))).toEqual({
    error: expect.stringContaining('all your attempts for today'),
  })
})

it('does not count attempts from earlier days', async () => {
  await addAttempts(plainTypeId, 5, { createdAt: new Date(Date.now() - 25 * 3_600_000) })
  await expect(startAssessmentAttempt(form(plainTypeId))).rejects.toThrow('NEXT_REDIRECT')
})

it('lets training staff start another attempt', async () => {
  await addAttempts(plainTypeId, 5, {})
  ctx = proctor
  await expect(startAssessmentAttempt(form(plainTypeId))).rejects.toThrow('NEXT_REDIRECT')
})

it('limits the lesson quiz as well', async () => {
  await addAttempts(quizTypeId, 5, {})
  expect(await startLessonQuiz(enrollmentId, lessonId)).toEqual({
    error: expect.stringContaining('all your attempts for today'),
  })
})

it('issues no course record for a lesson quiz taken outside the course', async () => {
  expect(await passSelfStarted(quizTypeId)).toBeNull()
})

it('still issues the record for an assessment that is not a lesson quiz', async () => {
  expect(await passSelfStarted(plainTypeId)).toBeTruthy()
})

it('counts the minimum time of one lesson at a time and keeps it across visits', async () => {
  const [first, second] = [randomUUID(), randomUUID()]
  await ctx.db((tx) =>
    tx.insert(trainingLessons).values(
      [first, second].map((id) => ({
        id,
        tenantId,
        courseId,
        moduleId,
        title: 'Timed',
        kind: 'rich' as const,
        completionRule: 'min_time' as const,
        minTimeSeconds: 600,
      })),
    ),
  )
  /** Let time pass by moving every running clock back. */
  const wait = (seconds: number) =>
    admin.sql`update training_lesson_progress
      set started_at = started_at - make_interval(secs => ${seconds}) where tenant_id = ${tenantId}`
  try {
    await startLesson(enrollmentId, first)
    await startLesson(enrollmentId, second)
    await wait(601)
    await expect(markLessonComplete(enrollmentId, first)).rejects.toThrow('10 more minutes')
    await startLesson(enrollmentId, first)
    await wait(400)
    await startLesson(enrollmentId, second)
    await wait(5)
    await expect(markLessonComplete(enrollmentId, first)).rejects.toThrow('4 more minutes')
    await startLesson(enrollmentId, first)
    await wait(200)
    await markLessonComplete(enrollmentId, first)
    await markLessonComplete(enrollmentId, second)
  } finally {
    await admin.db
      .delete(trainingLessonProgress)
      .where(eq(trainingLessonProgress.enrollmentId, enrollmentId))
    await admin.db
      .update(trainingLessons)
      .set({ deletedAt: new Date() })
      .where(inArray(trainingLessons.id, [first, second]))
  }
})

it.each([
  ['deactivated', { active: false }],
  ['deleted', { deletedAt: new Date() }],
  ['detached from the course', { courseId: null }],
])(
  'issues no record for an attempt held open until its assessment was %s',
  async (_how, retired) => {
    await expect(startAssessmentAttempt(form(plainTypeId))).rejects.toThrow('NEXT_REDIRECT')
    const [attempt] = await ctx.db((tx) => tx.select().from(trainingAssessments))
    const set = (fields: object) =>
      admin.db
        .update(trainingAssessmentTypes)
        .set(fields)
        .where(eq(trainingAssessmentTypes.id, plainTypeId))
    await set(retired)
    try {
      expect(await submitAssessmentAttempt(attempt!.id)).toEqual({
        ok: false,
        error: expect.stringContaining('no longer in use'),
      })
    } finally {
      await set({ active: true, deletedAt: null, courseId })
    }
    expect(await submitAssessmentAttempt(attempt!.id)).toEqual({ ok: true })
  },
)

it('issues no record for a deleted course', async () => {
  await expect(startAssessmentAttempt(form(plainTypeId))).rejects.toThrow('NEXT_REDIRECT')
  const [attempt] = await ctx.db((tx) => tx.select().from(trainingAssessments))
  const setDeleted = (deletedAt: Date | null) =>
    admin.db.update(trainingCourses).set({ deletedAt }).where(eq(trainingCourses.id, courseId))
  await setDeleted(new Date())
  try {
    expect(await submitAssessmentAttempt(attempt!.id)).toEqual({
      ok: false,
      error: expect.stringContaining('was deleted'),
    })
  } finally {
    await setDeleted(null)
  }
})

it('tells a reviewer that the course was deleted while the attempt waited', async () => {
  const [attempt] = await admin.db
    .insert(trainingAssessments)
    .values({
      tenantId,
      typeId: plainTypeId,
      personId,
      courseId,
      passingScore: 0,
      graded: true,
      status: 'in_progress',
      reviewStatus: 'pending',
    })
    .returning()
  const setDeleted = (deletedAt: Date | null) =>
    admin.db.update(trainingCourses).set({ deletedAt }).where(eq(trainingCourses.id, courseId))
  ctx = proctor
  await setDeleted(new Date())
  try {
    expect(await reviewAssessmentAttempt(attempt!.id, new FormData())).toEqual({
      ok: false,
      error: expect.stringContaining('was deleted'),
    })
  } finally {
    await setDeleted(null)
  }
  expect(await reviewAssessmentAttempt(attempt!.id, new FormData())).toEqual({ ok: true })
})
