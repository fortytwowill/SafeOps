import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import type { RequestContext } from '@beaconhs/tenant'
const auth = vi.hoisted(() => ({ context: null as RequestContext | null }))
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/auth', () => ({ requireRequestContext: async () => auth.context }))
import { eq } from 'drizzle-orm'
import { createClient, withTenant } from '@beaconhs/db'
import { complianceObligations, documents, tenants, tenantUsers, users } from '@beaconhs/db/schema'
import { bulkArchiveDocuments } from './_actions'

const url = process.env.DATABASE_URL,
  adminUrl = process.env.SUPERADMIN_DATABASE_URL
for (const value of [url, adminUrl]) {
  if (!value || !['localhost', '127.0.0.1'].includes(new URL(value).hostname))
    throw new Error('Bulk archive tests require an isolated localhost database')
}
const app = createClient({ url, max: 2 }),
  admin = createClient({ url: adminUrl, max: 2 })
const tenantId = randomUUID(),
  userId = randomUUID(),
  memberId = randomUUID()
const required = randomUUID(),
  free = randomUUID()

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
  await admin.db.insert(tenants).values({ id: tenantId, slug: tenantId, name: 'Bulk archive' })
  await admin.db.insert(users).values({ id: userId, name: 'M', email: `${userId}@example.test` })
  await admin.db.insert(tenantUsers).values({ id: memberId, tenantId, userId })
  await admin.db.insert(documents).values(
    [required, free].map((id) => ({
      id,
      tenantId,
      key: id,
      title: id === required ? 'Required' : 'Free',
      status: 'published' as const,
    })),
  )
  await admin.db.insert(complianceObligations).values({
    tenantId,
    title: 'Read it',
    sourceModule: 'document',
    targetRef: { documentId: required },
    subjectKind: 'per_person',
    recurrence: { kind: 'expiry' },
    recurrenceKind: 'expiry',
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

it('keeps a document that an active obligation requires', async () => {
  signIn('documents.manage')
  expect(await bulkArchiveDocuments({ documentIds: [required, free] })).toMatchObject({
    ok: true,
    updated: 1,
    blocked: [{ title: 'Required', reason: expect.stringContaining('compliance obligation') }],
  })
  const [row] = await admin.db.select().from(documents).where(eq(documents.id, required))
  expect(row!.status).toBe('published')
})
