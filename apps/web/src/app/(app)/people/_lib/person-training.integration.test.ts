import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import type { RequestContext } from '@beaconhs/tenant'

const mocks = vi.hoisted(() => ({ context: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('@/i18n/generated.server', () => ({
  getGeneratedTranslations: async () => (key: string) => key,
  getGeneratedValueTranslations: async () => (value: unknown) => value,
}))
vi.mock('@/lib/auth', () => ({ requireRequestContext: mocks.context }))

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
import PersonDetailPage from '../[id]/page'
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
    name: 'Confined space entry',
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
    .values({ id: skillTypeId, tenantId, authorityId, name: 'Tower crane' })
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

/** Every string in the page's element tree, without rendering its components. */
function textIn(node: unknown, seen = new Set<unknown>()): string[] {
  if (typeof node === 'string') return [node]
  if (typeof node !== 'object' || node === null || seen.has(node)) return []
  seen.add(node)
  return Object.values('props' in node ? (node.props as object) : node).flatMap((value) =>
    textIn(value, seen),
  )
}

it.each([
  ['training', 'Confined space entry'],
  ['skills', 'Tower crane'],
])('shows the %s tab of a profile only to people who may see it', async (tab, content) => {
  const page = async (personId: string, permission: string) => {
    mocks.context.mockResolvedValue({
      tenantId,
      userId: randomUUID(),
      personId,
      membership: null,
      isSuperAdmin: false,
      permissions: new Set([permission]),
      scopes: [],
      timezone: 'America/Toronto',
      locale: 'en',
      db: (run: Parameters<RequestContext['db']>[0]) => withTenant(app.db, tenantId, run),
    })
    return textIn(
      await PersonDetailPage({
        params: Promise.resolve({ id: subject }),
        searchParams: Promise.resolve({ tab }),
      }),
    )
  }
  expect(await page(subject, 'training.read.self')).toContain(content)
  expect(await page(colleague, 'training.read.self')).not.toContain(content)
})
