import { randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { createClient, withTenant } from '@beaconhs/db'
import { people, tenants, trainingCourses, trainingEnrollments, users } from '@beaconhs/db/schema'
import type { RequestContext } from '@beaconhs/tenant'

const mocks = vi.hoisted(() => ({ ctx: null as RequestContext | null }))
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', () => ({ redirect: vi.fn() }))
vi.mock('@/lib/auth', () => ({ requireRequestContext: async () => mocks.ctx }))
import { enrollInCourse } from './_actions'

const url = process.env.DATABASE_URL
const adminUrl = process.env.SUPERADMIN_DATABASE_URL
for (const value of [url, adminUrl]) {
  if (!value || !['localhost', '127.0.0.1'].includes(new URL(value).hostname)) {
    throw new Error('Enrollment tests require an isolated localhost database')
  }
}
const app = createClient({ url })
const admin = createClient({ url: adminUrl })
const tenantId = randomUUID()
const userId = randomUUID()
const personId = randomUUID()

beforeAll(async () => {
  await admin.db.insert(tenants).values({ id: tenantId, slug: tenantId, name: 'Enroll' })
  await admin.db.insert(users).values({ id: userId, name: 'U', email: `${userId}@example.com` })
  await admin.db.insert(people).values({ id: personId, tenantId, firstName: 'A', lastName: 'B' })
  mocks.ctx = {
    tenantId,
    userId,
    membership: { id: 'super-admin', displayName: 'Super Admin' },
    personId: null,
    isSuperAdmin: true,
    permissions: new Set(['training.record.create']),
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

it('assigns a course as super-admin without writing the synthetic membership id', async () => {
  const courseId = randomUUID()
  await admin.db.insert(trainingCourses).values({
    id: courseId,
    tenantId,
    code: courseId.slice(0, 8),
    name: 'Assigned course',
    deliveryType: 'self_paced',
  })
  await enrollInCourse(courseId, personId)
  const [enrollment] = await admin.db
    .select()
    .from(trainingEnrollments)
    .where(eq(trainingEnrollments.courseId, courseId))
  expect(enrollment).toMatchObject({ personId, assignedByTenantUserId: null })
})
