import { randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { createClient } from '@beaconhs/db'
import {
  people,
  tenants,
  trainingCertificates,
  trainingCourses,
  trainingRecords,
  trainingSkillAssignments,
  trainingSkillAuthorities,
  trainingSkillCertificates,
  trainingSkillTypes,
} from '@beaconhs/db/schema'

vi.mock('server-only', () => ({}))
vi.mock('@/i18n/generated', () => ({ GeneratedText: () => null, GeneratedValue: () => null }))
vi.mock('@/components/brand-logo', () => ({ LogoMark: () => null }))
import VerifyPage from './page'

const url = process.env.SUPERADMIN_DATABASE_URL
if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname))
  throw new Error('Verify page tests require an isolated localhost database')
const admin = createClient({ url })
const tenantId = randomUUID()
const personId = randomUUID()
const tokens = { course: randomUUID(), skill: randomUUID() }

const open = async (token: string) =>
  JSON.stringify(await VerifyPage({ params: Promise.resolve({ token }) }))

beforeAll(async () => {
  const [courseId, recordId, authorityId, skillTypeId, assignmentId] = Array.from(
    { length: 5 },
    () => randomUUID(),
  ) as [string, string, string, string, string]
  await admin.db.insert(tenants).values({ id: tenantId, slug: tenantId, name: 'Issuer' })
  await admin.db
    .insert(people)
    .values({ id: personId, tenantId, firstName: 'Ana', lastName: 'Diaz' })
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
  await admin.db
    .insert(trainingCertificates)
    .values({ tenantId, recordId, verifyToken: tokens.course })
  await admin.db.insert(trainingSkillAuthorities).values({ id: authorityId, tenantId, name: 'A' })
  await admin.db
    .insert(trainingSkillTypes)
    .values({ id: skillTypeId, tenantId, authorityId, name: 'Rigging' })
  await admin.db
    .insert(trainingSkillAssignments)
    .values({ id: assignmentId, tenantId, personId, skillTypeId, grantedOn: '2026-01-01' })
  await admin.db
    .insert(trainingSkillCertificates)
    .values({ tenantId, skillAssignmentId: assignmentId, verifyToken: tokens.skill })
})
beforeEach(async () => {
  await admin.db.update(tenants).set({ status: 'active' }).where(eq(tenants.id, tenantId))
  await admin.db.update(people).set({ deletedAt: null }).where(eq(people.id, personId))
})
afterAll(async () => {
  await admin.db.delete(tenants).where(eq(tenants.id, tenantId))
  await admin.sql.end()
})

it.each(['course', 'skill'] as const)('verifies a %s certificate', async (kind) => {
  expect(await open(tokens[kind])).toContain('Ana Diaz')
})

it.each(['course', 'skill'] as const)(
  'does not vouch for a %s certificate of a suspended workspace or a deleted person',
  async (kind) => {
    await admin.db.update(tenants).set({ status: 'suspended' }).where(eq(tenants.id, tenantId))
    expect(await open(tokens[kind])).not.toMatch(/Ana Diaz|Issuer/)
    await admin.db.update(tenants).set({ status: 'active' }).where(eq(tenants.id, tenantId))
    await admin.db.update(people).set({ deletedAt: new Date() }).where(eq(people.id, personId))
    expect(await open(tokens[kind])).not.toMatch(/Ana Diaz|Issuer/)
  },
)
