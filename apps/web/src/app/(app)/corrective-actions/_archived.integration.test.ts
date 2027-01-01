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
import { correctiveActions, tenantUsers, tenants, users } from '@beaconhs/db/schema'
import {
  appendCompleteStep,
  bulkReassignCorrectiveActions,
  closeCorrectiveAction,
  sendCorrectiveActionEmail,
  verifyCorrectiveAction,
} from './_actions'
import CorrectiveActionPage from './[id]/page'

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
    permissions: new Set(['ca.update', 'ca.verify', 'ca.read.self']),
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

/** The status action the page hands to its header. */
function statusAction(node: unknown): ((data: FormData) => Promise<void>) | undefined {
  if (Array.isArray(node)) return node.map(statusAction).find(Boolean)
  if (!node || typeof node !== 'object' || !('props' in node)) return undefined
  const props = node.props as Record<string, unknown>
  if (props.updateStatusAction) return props.updateStatusAction as never
  return Object.values(props).map(statusAction).find(Boolean)
}

it('changes nothing on an archived action', async () => {
  const page = await CorrectiveActionPage({
    params: Promise.resolve({ id: caId }),
    searchParams: Promise.resolve({}),
  })
  await admin.db
    .update(correctiveActions)
    .set({ deletedAt: new Date() })
    .where(eq(correctiveActions.id, caId))
  const stored = async () =>
    (await admin.db.select().from(correctiveActions).where(eq(correctiveActions.id, caId)))[0]!
  const before = await stored()

  const form = new FormData()
  form.set('id', caId)
  form.set('status', 'in_progress')
  await statusAction(page)!(form)
  expect(await stored()).toEqual(before)

  const missing = { ok: false, error: 'Corrective action not found.' }
  expect(await verifyCorrectiveAction({ caId, notes: 'ok' })).toEqual(missing)
  expect(await appendCompleteStep({ caId, kind: 'action_taken', description: 'x' })).toEqual(
    missing,
  )
  expect(await sendCorrectiveActionEmail({ caId, recipients: ['a@example.test'] })).toEqual(missing)
  expect(
    await bulkReassignCorrectiveActions({ caIds: [caId], newOwnerTenantUserId: memberId }),
  ).toMatchObject({ updated: 0, skipped: 1 })
  expect(await stored()).toEqual(before)
})

it('keeps the cost on a blank close and refuses sign-off that is not allowed', async () => {
  const add = async (values: Partial<typeof correctiveActions.$inferInsert>) => {
    const id = randomUUID()
    await admin.db.insert(correctiveActions).values({
      id,
      tenantId,
      reference: id,
      title: 'Costed',
      source: 'observation',
      severity: 'low',
      ownerTenantUserId: memberId,
      ...values,
    })
    return id
  }
  const costed = await add({ costImpact: '12.50' })
  expect(await closeCorrectiveAction({ caId: costed, costImpact: 'lots' })).toMatchObject({
    ok: false,
  })
  expect(await closeCorrectiveAction({ caId: costed, costImpact: '' })).toEqual({ ok: true })
  const [closed] = await admin.db
    .select()
    .from(correctiveActions)
    .where(eq(correctiveActions.id, costed))
  expect(closed).toMatchObject({ status: 'closed', costImpact: '12.50' })

  const cancelled = await add({ status: 'cancelled', verificationRequired: true })
  expect(await verifyCorrectiveAction({ caId: cancelled, notes: 'ok' })).toMatchObject({
    ok: false,
  })

  const open = await add({ verificationRequired: true })
  const own = auth.context!
  auth.context = { ...own, impersonation: { actor: { userId } } } as RequestContext
  expect(await verifyCorrectiveAction({ caId: open, notes: 'ok' })).toMatchObject({ ok: false })
  expect(await appendCompleteStep({ caId: open, kind: 'signature' })).toMatchObject({ ok: false })
  auth.context = own
})
