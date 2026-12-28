import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import type { RequestContext } from '@beaconhs/tenant'
const auth = vi.hoisted(() => ({ context: null as RequestContext | null }))
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/auth', () => ({ requireRequestContext: async () => auth.context }))
import { eq } from 'drizzle-orm'
import { createClient, withTenant } from '@beaconhs/db'
import {
  correctiveActions,
  documentManagementReviews,
  tenants,
  tenantUsers,
  users,
} from '@beaconhs/db/schema'
import { buildFlowAdapter } from '@/lib/flows/registry'
import { updateActionItems } from './actions'

const url = process.env.DATABASE_URL,
  adminUrl = process.env.SUPERADMIN_DATABASE_URL
for (const value of [url, adminUrl]) {
  if (!value || !['localhost', '127.0.0.1'].includes(new URL(value).hostname))
    throw new Error('Review action tests require an isolated localhost database')
}
const app = createClient({ url, max: 2 }),
  admin = createClient({ url: adminUrl, max: 2 })
const tenantId = randomUUID(),
  userId = randomUUID(),
  memberId = randomUUID()
const mine = randomUUID(),
  theirs = randomUUID(),
  reviewId = randomUUID()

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
    db: (run: Parameters<RequestContext['db']>[0]) => withTenant(app.db, tenantId, run),
  } as unknown as RequestContext
}

beforeAll(async () => {
  await admin.db.insert(tenants).values({ id: tenantId, slug: tenantId, name: 'Review action' })
  await admin.db.insert(users).values({ id: userId, name: 'M', email: `${userId}@example.test` })
  await admin.db.insert(tenantUsers).values({ id: memberId, tenantId, userId })
  await admin.db.insert(correctiveActions).values(
    [mine, theirs].map((id) => ({
      id,
      tenantId,
      reference: id === mine ? 'CA-mine' : 'CA-theirs',
      title: 'Fix',
      severity: 'low' as const,
      ownerTenantUserId: id === mine ? memberId : null,
    })),
  )
  await admin.db
    .insert(documentManagementReviews)
    .values({ id: reviewId, tenantId, title: 'Review', periodEnd: '2026-01-01' })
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

const linked = async () =>
  (
    await admin.db
      .select()
      .from(documentManagementReviews)
      .where(eq(documentManagementReviews.id, reviewId))
  )[0]!.actionItemsCreated
const printed = async (forViewer: boolean) => {
  const values = await buildFlowAdapter(auth.context!, 'module', 'documents', reviewId, {
    forViewer,
  })!.loadValues()
  return (values.action_items as { reference: string }[]).map((item) => item.reference).sort()
}

it('links and prints only the corrective actions the caller may read', async () => {
  signIn('documents.manage', 'ca.read.self')
  await updateActionItems(reviewId, [mine])
  await expect(updateActionItems(reviewId, [mine, theirs])).rejects.toThrow('not found')
  expect(await linked()).toEqual([mine])

  signIn('documents.manage', 'ca.read.all')
  await updateActionItems(reviewId, [mine, theirs])
  expect(await printed(true)).toEqual(['CA-mine', 'CA-theirs'])

  signIn('documents.manage', 'ca.read.self')
  expect(await printed(true)).toEqual(['CA-mine'])
  expect(await printed(false)).toEqual(['CA-mine', 'CA-theirs'])
  await updateActionItems(reviewId, [theirs])
  expect(await linked()).toEqual([theirs])
})
