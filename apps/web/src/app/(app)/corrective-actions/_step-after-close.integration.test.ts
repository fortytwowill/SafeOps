import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import type { RequestContext } from '@beaconhs/tenant'

const auth = vi.hoisted(() => ({ context: null as RequestContext | null }))
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', async (original) => ({
  ...(await original<object>()),
  redirect: vi.fn(),
}))
vi.mock('next/headers', () => ({
  headers: async () => new Headers(),
  cookies: async () => ({ getAll: () => [], get: () => undefined }),
}))
vi.mock('@/lib/auth', () => ({ requireRequestContext: async () => auth.context }))
vi.mock('@/i18n/generated.server', () => ({
  getGeneratedTranslations: async () => (key: string) => key,
  getGeneratedValueTranslations: async () => (value: unknown) => value,
  getEnumLabels: async () => (value: string) => value,
}))

import { eq } from 'drizzle-orm'
import { createClient, withTenant } from '@beaconhs/db'
import {
  caCompleteSteps,
  correctiveActions,
  tenantUsers,
  tenants,
  users,
} from '@beaconhs/db/schema'
import { appendCompleteStep } from './_actions'

const url = process.env.DATABASE_URL
const adminUrl = process.env.SUPERADMIN_DATABASE_URL
for (const value of [url, adminUrl]) {
  if (!value || !['localhost', '127.0.0.1'].includes(new URL(value).hostname))
    throw new Error('Corrective action tests require an isolated localhost database')
}
const app = createClient({ url, max: 4 })
const admin = createClient({ url: adminUrl, max: 2 })
const tenantId = randomUUID()
const userId = randomUUID()
const memberId = randomUUID()
const caId = randomUUID()

beforeAll(async () => {
  await admin.db.insert(tenants).values({ id: tenantId, slug: tenantId, name: 'Actions' })
  await admin.db.insert(users).values({ id: userId, name: 'U', email: `${userId}@example.test` })
  await admin.db.insert(tenantUsers).values({ id: memberId, tenantId, userId, status: 'active' })
  await admin.db.insert(correctiveActions).values({
    id: caId,
    tenantId,
    reference: 'CA-1',
    title: 'Fix the guard',
    source: 'observation',
    severity: 'low',
    ownerTenantUserId: memberId,
    verificationRequired: true,
  })
  auth.context = {
    tenantId,
    userId,
    membership: { id: memberId, displayName: 'U' },
    personId: null,
    isSuperAdmin: false,
    permissions: new Set(['ca.update']),
    scopes: [],
    timezone: 'UTC',
    locale: 'en',
    db: (run: never) => withTenant(app.db, tenantId, run),
  } as unknown as RequestContext
})
afterAll(async () => {
  await admin.db.delete(tenants).where(eq(tenants.id, tenantId))
  await admin.db.delete(users).where(eq(users.id, userId))
  await app.sql.end()
  await admin.sql.end()
})

it('adds no step to an action that closes while the step is being saved', async () => {
  let saving!: ReturnType<typeof appendCompleteStep>
  await admin.db.transaction(async (tx) => {
    await tx
      .update(correctiveActions)
      .set({ locked: true, status: 'closed' })
      .where(eq(correctiveActions.id, caId))
    saving = appendCompleteStep({ caId, kind: 'action_taken', description: 'Late' })
    // The close commits only after the step has passed its first lock check.
    await Promise.race([saving, new Promise((done) => setTimeout(done, 500))])
  })
  expect(await saving).toEqual({ ok: false, error: 'This action is locked.' })
  expect(
    await admin.db.select().from(caCompleteSteps).where(eq(caCompleteSteps.caId, caId)),
  ).toEqual([])
})
