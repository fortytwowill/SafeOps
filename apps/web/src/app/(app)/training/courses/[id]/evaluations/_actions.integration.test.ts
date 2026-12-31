import { randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { createClient, withTenant } from '@beaconhs/db'
import {
  people,
  tenants,
  trainingCourseModules,
  trainingCourses,
  trainingEnrollments,
  trainingLessonProgress,
  trainingLessons,
  users,
} from '@beaconhs/db/schema'
import type { RequestContext } from '@beaconhs/tenant'

const mocks = vi.hoisted(() => ({ ctx: null as RequestContext | null }))
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/auth', () => ({ requireRequestContext: async () => mocks.ctx }))
import { evaluatePractical } from './_actions'

const url = process.env.DATABASE_URL
const adminUrl = process.env.SUPERADMIN_DATABASE_URL
for (const value of [url, adminUrl]) {
  if (!value || !['localhost', '127.0.0.1'].includes(new URL(value).hostname)) {
    throw new Error('Evaluation tests require an isolated localhost database')
  }
}
const app = createClient({ url })
const admin = createClient({ url: adminUrl })
const tenantId = randomUUID()
const userId = randomUUID()
const personId = randomUUID()

beforeAll(async () => {
  await admin.db.insert(tenants).values({ id: tenantId, slug: tenantId, name: 'Evaluation' })
  await admin.db.insert(users).values({ id: userId, name: 'U', email: `${userId}@example.com` })
  await admin.db.insert(people).values({ id: personId, tenantId, firstName: 'A', lastName: 'B' })
  mocks.ctx = {
    tenantId,
    userId,
    membership: { id: 'super-admin', displayName: 'Super Admin' },
    personId: null,
    isSuperAdmin: true,
    permissions: new Set(['*']),
    scopes: [],
    timezone: 'UTC',
    locale: 'en',
    db: (run: Parameters<RequestContext['db']>[0]) => withTenant(app.db, tenantId, run),
  } as unknown as RequestContext
})

afterAll(async () => {
  await admin.db.delete(tenants).where(eq(tenants.id, tenantId))
  await admin.db.delete(users).where(eq(users.id, userId))
  await Promise.all([app.sql.end(), admin.sql.end()])
})

it('records a super-admin practical evaluation without the synthetic membership id', async () => {
  const courseId = randomUUID()
  await admin.db.insert(trainingCourses).values({
    id: courseId,
    tenantId,
    code: courseId.slice(0, 8),
    name: 'Practical course',
    deliveryType: 'classroom',
  })
  const moduleId = randomUUID()
  await admin.db
    .insert(trainingCourseModules)
    .values({ id: moduleId, tenantId, courseId, title: 'Module' })
  const lessonId = randomUUID()
  await admin.db.insert(trainingLessons).values({
    id: lessonId,
    tenantId,
    courseId,
    moduleId,
    title: 'Practical',
    kind: 'practical',
    completionRule: 'evaluator',
    practicalCriteria: [{ id: 'step', text: 'Step' }],
  })
  const enrollmentId = randomUUID()
  await admin.db.insert(trainingEnrollments).values({
    id: enrollmentId,
    tenantId,
    courseId,
    personId,
    status: 'in_progress',
  })
  expect(
    await evaluatePractical({
      courseId,
      enrollmentId,
      lessonId,
      pass: false,
      criteriaResults: { step: false },
      notes: null,
      signatureDataUrl: null,
    }),
  ).toEqual({ ok: true, courseCompleted: false })
  const [progress] = await admin.db
    .select()
    .from(trainingLessonProgress)
    .where(eq(trainingLessonProgress.enrollmentId, enrollmentId))
  expect(progress?.evaluatedByTenantUserId).toBeNull()
})
