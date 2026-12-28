import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import type { RequestContext } from '@beaconhs/tenant'
const auth = vi.hoisted(() => ({ context: null as RequestContext | null }))
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/auth', () => ({ requireRequestContext: async () => auth.context }))
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NOT_FOUND')
  },
  redirect: vi.fn(),
  unstable_rethrow: vi.fn(),
}))
import { eq } from 'drizzle-orm'
import { createClient, withTenant } from '@beaconhs/db'
import {
  auditLog,
  domainEventOutbox,
  hazidAssessments,
  hazidAssessmentSignatures,
  people,
  tenants,
  tenantUsers,
  users,
} from '@beaconhs/db/schema'
import { addSigningCrew, removeSigningCrew, requestCrewSignatures } from './_signing-actions'

const url = process.env.DATABASE_URL,
  adminUrl = process.env.SUPERADMIN_DATABASE_URL
for (const value of [url, adminUrl]) {
  if (!value || !['localhost', '127.0.0.1'].includes(new URL(value).hostname))
    throw new Error('Signature requests tests require an isolated localhost database')
}
const app = createClient({ url, max: 2 }),
  admin = createClient({ url: adminUrl, max: 2 })
const tenantId = randomUUID(),
  userId = randomUUID(),
  memberId = randomUUID()
const assessmentId = randomUUID(),
  personId = randomUUID()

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
  await admin.db
    .insert(tenants)
    .values({ id: tenantId, slug: tenantId, name: 'Signature requests' })
  await admin.db.insert(users).values({ id: userId, name: 'M', email: `${userId}@example.test` })
  await admin.db.insert(tenantUsers).values({ id: memberId, tenantId, userId })
  await admin.db
    .insert(people)
    .values({ id: personId, tenantId, userId, firstName: 'A', lastName: 'B' })
  await admin.db.insert(hazidAssessments).values({
    id: assessmentId,
    tenantId,
    reference: 'HA-1',
    occurredAt: new Date(),
    reportedByTenantUserId: memberId,
  })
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

it('keeps the resend wait when a crew member is removed and added again', async () => {
  signIn('hazid.read.all', 'hazid.update')
  const add = () => addSigningCrew({ assessmentId, personIds: [personId], externalNames: [] })
  expect(await add()).toMatchObject({ ok: true })
  expect(await requestCrewSignatures(assessmentId)).toMatchObject({ ok: true })
  const [slot] = await admin.db
    .select()
    .from(hazidAssessmentSignatures)
    .where(eq(hazidAssessmentSignatures.assessmentId, assessmentId))
  expect(
    await removeSigningCrew({
      assessmentId,
      signatureId: slot!.id,
      revision: slot!.revision,
      signedAt: null,
    }),
  ).toMatchObject({ ok: true })
  expect(await add()).toMatchObject({ ok: true })
  expect(await requestCrewSignatures(assessmentId)).toMatchObject({ ok: false })

  await admin.db
    .update(auditLog)
    .set({ occurredAt: new Date(Date.now() - 61_000) })
    .where(eq(auditLog.tenantId, tenantId))
  expect(await requestCrewSignatures(assessmentId)).toMatchObject({ ok: true })
  const events = await admin.db
    .select()
    .from(domainEventOutbox)
    .where(eq(domainEventOutbox.tenantId, tenantId))
  expect(events.filter((row) => row.eventType === 'hazid.signature_requested')).toHaveLength(2)
})
