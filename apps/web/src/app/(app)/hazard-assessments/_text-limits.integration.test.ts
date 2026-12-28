import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import type { RequestContext } from '@beaconhs/tenant'
const auth = vi.hoisted(() => ({ context: null as RequestContext | null }))
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/auth', () => ({ requireRequestContext: async () => auth.context }))
vi.mock('@/lib/audit', () => ({ recordAudit: vi.fn(), recordAuditInTransaction: vi.fn() }))
import { eq } from 'drizzle-orm'
import { createClient, withTenant } from '@beaconhs/db'
import {
  hazidAssessmentHazards,
  hazidAssessmentQuestions,
  hazidAssessments,
  tenants,
  tenantUsers,
  users,
} from '@beaconhs/db/schema'
import { hazardAssessmentRecordSaver } from './_record-edits'

const url = process.env.DATABASE_URL,
  adminUrl = process.env.SUPERADMIN_DATABASE_URL
for (const value of [url, adminUrl]) {
  if (!value || !['localhost', '127.0.0.1'].includes(new URL(value).hostname))
    throw new Error('Assessment text tests require an isolated localhost database')
}
const app = createClient({ url, max: 2 }),
  admin = createClient({ url: adminUrl, max: 2 })
const tenantId = randomUUID(),
  userId = randomUUID(),
  memberId = randomUUID()
const assessmentId = randomUUID(),
  hazardId = randomUUID(),
  questionId = randomUUID()

function signIn(...permissions: string[]) {
  auth.context = {
    tenantId,
    userId,
    membership: { id: memberId, displayName: 'Member' },
    personId: null,
    isSuperAdmin: false,
    permissions: new Set(permissions),
    scopes: [],
    timezone: 'UTC',
    locale: 'en',
    defaultLocale: 'en',
    db: (run: Parameters<RequestContext['db']>[0]) => withTenant(app.db, tenantId, run),
  } as unknown as RequestContext
}

beforeAll(async () => {
  await admin.db.insert(tenants).values({ id: tenantId, slug: tenantId, name: 'Assessment text' })
  await admin.db.insert(users).values({ id: userId, name: 'M', email: `${userId}@example.test` })
  await admin.db.insert(tenantUsers).values({ id: memberId, tenantId, userId })
  await admin.db.insert(hazidAssessments).values({
    id: assessmentId,
    tenantId,
    reference: 'HA-1',
    occurredAt: new Date(),
    reportedByTenantUserId: memberId,
  })
  await admin.db
    .insert(hazidAssessmentHazards)
    .values({ id: hazardId, tenantId, assessmentId, name: 'H' })
  await admin.db
    .insert(hazidAssessmentQuestions)
    .values({ id: questionId, tenantId, assessmentId, question: 'Q', questionType: 'text' })
})
afterAll(async () => {
  try {
    await admin.db.delete(tenants).where(eq(tenants.id, tenantId))
    await admin.db.delete(users).where(eq(users.id, userId))
  } finally {
    await app.sql.end()
    await admin.sql.end()
  }
})

it.each([
  ['locationOnSite', 500, (length: number) => 'x'.repeat(length)],
  ['jobScope', 200_000, (length: number) => `<p>${'x'.repeat(length - 7)}</p>`],
  [`hazards:${hazardId}:specificControls`, 10_000, (length: number) => 'x'.repeat(length)],
  [`questions:${questionId}:answer`, 10_000, (length: number) => 'x'.repeat(length)],
])('limits the text of %s', async (fieldId, limit, text) => {
  signIn('hazid.read.all', 'hazid.update')
  const save = (value: string) =>
    hazardAssessmentRecordSaver(auth.context!, assessmentId, [{ fieldId, value, base: '' }])
  expect(await save(text(limit + 1))).toMatchObject({ rejected: [{ fieldId }] })
  expect(await save(text(limit))).toMatchObject({ rejected: [] })
})
