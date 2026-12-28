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
}))
vi.mock('@/lib/audit', () => ({ recordAudit: vi.fn(), recordAuditInTransaction: vi.fn() }))
import { eq } from 'drizzle-orm'
import { createClient, withTenant } from '@beaconhs/db'
import {
  hazidAssessmentHazards,
  hazidAssessments,
  tenants,
  tenantUsers,
  users,
} from '@beaconhs/db/schema'
import { reviewAssessment } from './_actions'
import { hazidContentVersion } from '@/lib/hazid-signing'

const url = process.env.DATABASE_URL,
  adminUrl = process.env.SUPERADMIN_DATABASE_URL
for (const value of [url, adminUrl]) {
  if (!value || !['localhost', '127.0.0.1'].includes(new URL(value).hostname))
    throw new Error('Safety review tests require an isolated localhost database')
}
const app = createClient({ url, max: 2 }),
  admin = createClient({ url: adminUrl, max: 2 })
const tenantId = randomUUID(),
  userId = randomUUID(),
  memberId = randomUUID()
const assessmentId = randomUUID(),
  hazardId = randomUUID()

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
  await admin.db.insert(tenants).values({ id: tenantId, slug: tenantId, name: 'Safety review' })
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
    .values({ id: hazardId, tenantId, assessmentId, name: 'First' })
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

const load = async () =>
  (await admin.db.select().from(hazidAssessments).where(eq(hazidAssessments.id, assessmentId)))[0]!
const rename = (name: string) =>
  auth.context!.db((tx) =>
    tx.update(hazidAssessmentHazards).set({ name }).where(eq(hazidAssessmentHazards.id, hazardId)),
  )

it('binds a decision to the content that was read', async () => {
  signIn('hazid.read.all', 'hazid.review')
  const read = async () => {
    const row = await load()
    return auth.context!.db((tx) => hazidContentVersion(auth.context as never, tx, row))
  }
  const approve = (version: string) => {
    const data = new FormData()
    data.set('id', assessmentId)
    data.set('decision', 'approved')
    data.set('version', version)
    return reviewAssessment(data)
  }
  const stale = await read()
  await rename('Second')
  await expect(approve(stale)).rejects.toThrow('The assessment changed')
  expect((await load()).reviewStatus).toBe('pending')

  await approve(await read())
  expect((await load()).reviewStatus).toBe('approved')
  // A second decision on the same content is still possible.
  await approve(await read())
  await rename('Third')
  expect((await load()).reviewStatus).toBe('pending')
})
