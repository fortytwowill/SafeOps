import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import type { RequestContext } from '@beaconhs/tenant'
const auth = vi.hoisted(() => ({ context: null as RequestContext | null }))
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/auth', () => ({ requireRequestContext: async () => auth.context }))
import { eq } from 'drizzle-orm'
import { createClient, withTenant } from '@beaconhs/db'
import { aiConversations, documents, tenants, tenantUsers, users } from '@beaconhs/db/schema'
import { appendDocMessages, loadDocConversation, newDocConversation } from './_ai-actions'

const url = process.env.DATABASE_URL,
  adminUrl = process.env.SUPERADMIN_DATABASE_URL
for (const value of [url, adminUrl]) {
  if (!value || !['localhost', '127.0.0.1'].includes(new URL(value).hostname))
    throw new Error('Document chat tests require an isolated localhost database')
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
  await admin.db.insert(tenants).values({ id: tenantId, slug: tenantId, name: 'Document chat' })
  await admin.db.insert(users).values({ id: userId, name: 'M', email: `${userId}@example.test` })
  await admin.db.insert(tenantUsers).values({ id: memberId, tenantId, userId })
  await admin.db
    .insert(documents)
    .values({ id: documentId, tenantId, key: 'D1', title: 'Procedure', status: 'published' })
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

it('stores assistant chat only for someone who can run the assistant', async () => {
  signIn('documents.read', 'documents.manage')
  const { conversationId } = await newDocConversation(documentId)
  const message = { conversationId, messages: [{ role: 'user' as const, content: 'Hi' }] }
  expect(await appendDocMessages(message)).toEqual({ ok: true })

  signIn('documents.read')
  await expect(newDocConversation(documentId)).rejects.toThrow('documents.manage')
  await expect(appendDocMessages(message)).rejects.toThrow('documents.manage')
  expect((await loadDocConversation(documentId)).messages).toHaveLength(1)
  expect(
    await admin.db.select().from(aiConversations).where(eq(aiConversations.tenantId, tenantId)),
  ).toHaveLength(1)
})
