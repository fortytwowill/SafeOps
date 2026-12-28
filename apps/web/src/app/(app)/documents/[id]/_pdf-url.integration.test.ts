import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import type { RequestContext } from '@beaconhs/tenant'
const auth = vi.hoisted(() => ({ context: null as RequestContext | null }))
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/auth', () => ({ requireRequestContext: async () => auth.context }))
import { eq } from 'drizzle-orm'
import { createClient, withTenant } from '@beaconhs/db'
import { documents, documentVersions, tenants, tenantUsers, users } from '@beaconhs/db/schema'
import { getDocumentPdfUrl } from './_actions'

const url = process.env.DATABASE_URL,
  adminUrl = process.env.SUPERADMIN_DATABASE_URL
for (const value of [url, adminUrl]) {
  if (!value || !['localhost', '127.0.0.1'].includes(new URL(value).hostname))
    throw new Error('PDF url tests require an isolated localhost database')
}
const app = createClient({ url, max: 2 }),
  admin = createClient({ url: adminUrl, max: 2 })
const tenantId = randomUUID(),
  userId = randomUUID(),
  memberId = randomUUID()
const documentId = randomUUID()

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
  await admin.db.insert(tenants).values({ id: tenantId, slug: tenantId, name: 'PDF url' })
  await admin.db.insert(users).values({ id: userId, name: 'M', email: `${userId}@example.test` })
  await admin.db.insert(tenantUsers).values({ id: memberId, tenantId, userId })
  await admin.db
    .insert(documents)
    .values({ id: documentId, tenantId, key: 'D1', title: 'Procedure', status: 'published' })
  await admin.db.insert(documentVersions).values({
    tenantId,
    documentId,
    version: 1,
    publishedAt: new Date(),
    renderStatus: 'failed',
    renderError: 'soffice: /tmp/internal',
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

it('shows the stored render failure only to a document manager', async () => {
  signIn('documents.read')
  expect(await getDocumentPdfUrl(documentId)).toEqual({
    ok: false,
    error: 'The PDF render failed.',
  })
  signIn('documents.read', 'documents.manage')
  expect(await getDocumentPdfUrl(documentId)).toEqual({
    ok: false,
    error: 'soffice: /tmp/internal',
  })
})
