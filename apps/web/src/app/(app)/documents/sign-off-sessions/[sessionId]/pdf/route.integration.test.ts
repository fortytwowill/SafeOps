import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import type { RequestContext } from '@beaconhs/tenant'
const auth = vi.hoisted(() => ({ context: null as RequestContext | null }))
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/auth', () => ({ requireRequestContext: async () => auth.context }))
vi.mock('@/lib/audit', () => ({ recordAudit: vi.fn() }))
vi.mock('@/lib/module-pdf', () => ({ renderModulePdfResponse: async () => new Response('pdf') }))
import { eq } from 'drizzle-orm'
import { createClient, withTenant } from '@beaconhs/db'
import {
  documentAcknowledgmentSessions,
  documents,
  documentVersions,
  tenants,
  tenantUsers,
  users,
} from '@beaconhs/db/schema'
import { GET } from './route'

const url = process.env.DATABASE_URL,
  adminUrl = process.env.SUPERADMIN_DATABASE_URL
for (const value of [url, adminUrl]) {
  if (!value || !['localhost', '127.0.0.1'].includes(new URL(value).hostname))
    throw new Error('Register PDF tests require an isolated localhost database')
}
const app = createClient({ url, max: 2 }),
  admin = createClient({ url: adminUrl, max: 2 })
const tenantId = randomUUID(),
  userId = randomUUID(),
  memberId = randomUUID()
const documentId = randomUUID(),
  versionId = randomUUID(),
  sessionId = randomUUID()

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
  await admin.db.insert(tenants).values({ id: tenantId, slug: tenantId, name: 'Register PDF' })
  await admin.db.insert(users).values({ id: userId, name: 'M', email: `${userId}@example.test` })
  await admin.db.insert(tenantUsers).values({ id: memberId, tenantId, userId })
  await admin.db.insert(documents).values({ id: documentId, tenantId, key: 'D1', title: 'D' })
  await admin.db
    .insert(documentVersions)
    .values({ id: versionId, tenantId, documentId, version: 1 })
  await admin.db
    .insert(documentAcknowledgmentSessions)
    .values({ id: sessionId, tenantId, documentId, versionId })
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

it('prints the register of a withdrawn document only for a manager', async () => {
  const status = async () =>
    (await GET(new Request('http://localhost/'), { params: Promise.resolve({ sessionId }) })).status
  const set = (values: Partial<typeof documents.$inferInsert>) =>
    admin.db.update(documents).set(values).where(eq(documents.id, documentId))

  signIn('documents.read', 'documents.signoff')
  await set({ status: 'published' })
  expect(await status()).toBe(200)
  await set({ status: 'archived' })
  expect(await status()).toBe(404)
  await set({ status: 'published', deletedAt: new Date() })
  expect(await status()).toBe(404)
  signIn('documents.manage')
  expect(await status()).toBe(200)
})
