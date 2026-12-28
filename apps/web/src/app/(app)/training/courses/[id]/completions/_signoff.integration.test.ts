import { randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { createClient, withTenant } from '@beaconhs/db'
import {
  people,
  tenants,
  tenantUsers,
  trainingCourseModules,
  trainingCourses,
  trainingEnrollments,
  trainingLessons,
  trainingRecords,
  users,
} from '@beaconhs/db/schema'
import type { RequestContext } from '@beaconhs/tenant'

vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/auth', () => ({ requireRequestContext: async () => ctx }))
import { markLessonComplete } from '../../../learn/_actions'
import { completeCourseEnrollment } from './_actions'

for (const url of [process.env.DATABASE_URL, process.env.SUPERADMIN_DATABASE_URL]) {
  if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname))
    throw new Error('Course sign-off tests require an isolated localhost database')
}
const app = createClient({ url: process.env.DATABASE_URL })
const admin = createClient({ url: process.env.SUPERADMIN_DATABASE_URL })
const [tenantId, memberId] = [randomUUID(), randomUUID()]
const learner = { userId: randomUUID(), personId: randomUUID() }
let ctx: RequestContext
function as(permission: string) {
  ctx = {
    tenantId,
    ...learner,
    membership: { id: memberId, displayName: 'Member' },
    isSuperAdmin: false,
    permissions: new Set([permission]),
    scopes: [],
    timezone: 'America/Toronto',
    locale: 'en',
    db: (run: Parameters<RequestContext['db']>[0]) => withTenant(app.db, tenantId, run),
  } as unknown as RequestContext
}

async function enrolled(
  course: Partial<typeof trainingCourses.$inferInsert>,
  kinds: ('rich' | 'practical')[] = ['rich'],
) {
  const [courseId, moduleId, enrollmentId, readId] = [
    randomUUID(),
    randomUUID(),
    randomUUID(),
    randomUUID(),
  ]
  await admin.db.insert(trainingCourses).values({
    id: courseId,
    tenantId,
    code: courseId.slice(0, 8),
    name: 'Course',
    deliveryType: 'self_paced',
    ...course,
  })
  await admin.db
    .insert(trainingCourseModules)
    .values({ id: moduleId, tenantId, courseId, title: 'Module' })
  await admin.db.insert(trainingLessons).values(
    kinds.map((kind) => ({
      ...(kind === 'rich' ? { id: readId } : {}),
      tenantId,
      courseId,
      moduleId,
      kind,
      title: kind,
      isRequired: kind === 'rich',
    })),
  )
  await admin.db.insert(trainingEnrollments).values({
    id: enrollmentId,
    tenantId,
    courseId,
    personId: learner.personId,
    status: 'in_progress',
  })
  const signOff = async () => {
    as('training.course.manage')
    const form = new FormData()
    form.set('note', 'Watched the lift')
    await completeCourseEnrollment(courseId, enrollmentId, form)
  }
  const finish = async () => {
    as('training.read.self')
    await markLessonComplete(enrollmentId, readId)
  }
  const state = async () => {
    const [enrollment] = await admin.db
      .select()
      .from(trainingEnrollments)
      .where(eq(trainingEnrollments.id, enrollmentId))
    const records = await admin.db
      .select()
      .from(trainingRecords)
      .where(eq(trainingRecords.courseId, courseId))
    return { enrollment: enrollment!, records }
  }
  return { signOff, finish, state }
}

beforeAll(async () => {
  await admin.db.insert(tenants).values({ id: tenantId, slug: tenantId, name: 'Sign-off' })
  await admin.db
    .insert(users)
    .values({ id: learner.userId, name: 'U', email: `${learner.userId}@example.test` })
  await admin.db
    .insert(tenantUsers)
    .values({ id: memberId, tenantId, userId: learner.userId, status: 'active' })
  await admin.db.insert(people).values({
    id: learner.personId,
    tenantId,
    userId: learner.userId,
    firstName: 'A',
    lastName: 'B',
  })
})
afterAll(async () => {
  await admin.db.delete(tenants).where(eq(tenants.id, tenantId))
  await admin.db.delete(users).where(eq(users.id, learner.userId))
  await Promise.all([app.sql.end(), admin.sql.end()])
})

it.each([{ requiresEvaluator: true }, { deliveryType: 'on_the_job' as const }])(
  'lets staff sign off a finished learner when the course has no practical: %o',
  async (settings) => {
    const course = await enrolled(settings)
    await expect(course.signOff()).rejects.toThrow('not finished the required lessons')
    await course.finish()
    expect((await course.state()).enrollment.status).toBe('in_progress')

    await course.signOff()
    const { enrollment, records } = await course.state()
    expect(enrollment).toMatchObject({
      status: 'completed',
      completionReviewedByTenantUserId: memberId,
      completionReviewNote: 'Watched the lift',
      recordId: records[0]!.id,
    })
    expect(records).toHaveLength(1)
    expect(records[0]!.instructor).toBe('Evaluator sign-off')
  },
)

it('leaves a course with a practical to the evaluation grid', async () => {
  const course = await enrolled({ requiresEvaluator: true }, ['rich', 'practical'])
  await course.finish()
  await expect(course.signOff()).rejects.toThrow('not completed from this screen')
})

it('refuses a learner who tries to sign themselves off', async () => {
  const course = await enrolled({ requiresEvaluator: true })
  await course.finish()
  const denied = completeCourseEnrollment(randomUUID(), randomUUID(), new FormData())
  await expect(denied).rejects.toThrow('training.course.manage')
  expect((await course.state()).records).toHaveLength(0)
})
