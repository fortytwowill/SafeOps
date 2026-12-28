import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import type { RequestContext } from '@beaconhs/tenant'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/auth', () => ({ requireRequestContext: vi.fn() }))

import { eq } from 'drizzle-orm'
import { createClient, withTenant } from '@beaconhs/db'
import {
  people,
  tenants,
  trainingCourses,
  trainingRecords,
  trainingSkillAssignments,
  trainingSkillAuthorities,
  trainingSkillTypes,
} from '@beaconhs/db/schema'
import { loadPersonTraining } from './person-training'

const url = process.env.DATABASE_URL
const adminUrl = process.env.SUPERADMIN_DATABASE_URL
for (const value of [url, adminUrl]) {
  if (!value || !['localhost', '127.0.0.1'].includes(new URL(value).hostname))
    throw new Error('Person training tests require an isolated localhost database')
}
const app = createClient({ url, max: 1 })
const admin = createClient({ url: adminUrl, max: 1 })
const tenantId = randomUUID()
const [subject, colleague] = [randomUUID(), randomUUID()]

const load = (personId: string | null, ...permissions: string[]) => {
  const ctx = {
    tenantId,
    personId,
    isSuperAdmin: false,
    permissions: new Set(permissions),
  } as unknown as RequestContext
  return withTenant(app.db, tenantId, (tx) => loadPersonTraining(ctx, tx, subject))
}

beforeAll(async () => {
  const [courseId, skillTypeId, authorityId] = [randomUUID(), randomUUID(), randomUUID()]
  await admin.db.insert(tenants).values({ id: tenantId, slug: tenantId, name: 'Profile' })
  await admin.db
    .insert(people)
    .values([subject, colleague].map((id) => ({ id, tenantId, firstName: 'A', lastName: 'B' })))
  await admin.db.insert(trainingCourses).values({
    id: courseId,
    tenantId,
    code: 'C1',
    name: 'Course',
    deliveryType: 'self_paced',
  })
  await admin.db.insert(trainingRecords).values({
    tenantId,
    personId: subject,
    courseId,
    source: 'external_upload',
    completedOn: '2026-01-05',
  })
  await admin.db.insert(trainingSkillAuthorities).values({ id: authorityId, tenantId, name: 'A' })
  await admin.db
    .insert(trainingSkillTypes)
    .values({ id: skillTypeId, tenantId, authorityId, name: 'Crane' })
  await admin.db
    .insert(trainingSkillAssignments)
    .values({ tenantId, personId: subject, skillTypeId, grantedOn: '2026-01-05' })
})
afterAll(async () => {
  await admin.db.delete(tenants).where(eq(tenants.id, tenantId))
  await app.sql.end()
  await admin.sql.end()
})

it.each([
  ['a colleague who may read only their own training', colleague, 'training.read.self'],
  ['an account with no person record', null, 'people.read'],
])('hides training and skills from %s', async (_who, personId, permission) => {
  expect(await load(personId, permission)).toEqual({ training: [], skills: [] })
})

it.each([
  ['the person', subject, 'training.read.self'],
  ['a reader of all training', colleague, 'training.read.all'],
  ['staff who record training', colleague, 'training.record.create'],
  ['a training manager', colleague, 'training.course.manage'],
])('shows training and skills to %s', async (_who, personId, permission) => {
  const { training, skills } = await load(personId, permission)
  expect([training.length, skills.length]).toEqual([1, 1])
})
