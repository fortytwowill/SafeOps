import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import type { RequestContext } from '@beaconhs/tenant'

const auth = vi.hoisted(() => ({ context: null as RequestContext | null }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/auth', () => ({ requireRequestContext: async () => auth.context }))
vi.mock('@/lib/audit', () => ({ recordAudit: vi.fn(), recordAuditInTransaction: vi.fn() }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))

import { eq } from 'drizzle-orm'
import { createClient, withTenant } from '@beaconhs/db'
import {
  aiConversations,
  aiConversationShares,
  tenants,
  tenantUsers,
  users,
} from '@beaconhs/db/schema'
import { getShareData, loadAssistantShareTargets, shareAssistantConversation } from './_actions'

const url = process.env.DATABASE_URL
const adminUrl = process.env.SUPERADMIN_DATABASE_URL
for (const value of [url, adminUrl]) {
  if (!value || !['localhost', '127.0.0.1'].includes(new URL(value).hostname))
    throw new Error('Assistant sharing tests require an isolated localhost database')
}
const app = createClient({ url, max: 2 })
const admin = createClient({ url: adminUrl, max: 2 })
const tenantId = randomUUID()
const owner = randomUUID()
const colleague = randomUUID()
const conversationId = randomUUID()

beforeAll(async () => {
  await admin.db.insert(tenants).values({ id: tenantId, slug: tenantId, name: 'Chats' })
  for (const id of [owner, colleague]) {
    await admin.db.insert(users).values({ id, name: 'P', email: `${id}@example.test` })
    await admin.db.insert(tenantUsers).values({ tenantId, userId: id, status: 'active' })
  }
  await admin.db
    .insert(aiConversations)
    .values({ id: conversationId, tenantId, userId: owner, scope: 'assistant', title: 'Private' })
})
beforeEach(() => {
  auth.context = {
    tenantId,
    userId: owner,
    membership: null,
    isSuperAdmin: false,
    permissions: new Set(['assistant.use']),
    scopes: [],
    db: (run: never) => withTenant(app.db, tenantId, run),
  } as unknown as RequestContext
})
afterAll(async () => {
  await admin.db.delete(tenants).where(eq(tenants.id, tenantId))
  for (const id of [owner, colleague]) await admin.db.delete(users).where(eq(users.id, id))
  await app.sql.end()
  await admin.sql.end()
})

const share = () =>
  shareAssistantConversation({ conversationId, targetType: 'user', targetId: colleague })
const shares = async () =>
  (
    await admin.db
      .select()
      .from(aiConversationShares)
      .where(eq(aiConversationShares.conversationId, conversationId))
  ).length

it('shares no conversation while viewing as its owner', async () => {
  auth.context!.impersonation = { actor: { userId: colleague } } as never
  await expect(share()).rejects.toThrow('blocked while impersonating')
  expect(await shares()).toBe(0)
})

it('offers and takes share targets only from a member who may use the assistant', async () => {
  auth.context!.permissions = new Set()
  const targets = () =>
    loadAssistantShareTargets({ conversationId, targetType: 'user', query: 'example' })
  await expect(share()).rejects.toThrow('assistant.use')
  await expect(getShareData(conversationId)).rejects.toThrow('assistant.use')
  await expect(targets()).rejects.toThrow('assistant.use')

  auth.context!.permissions = new Set(['assistant.use'])
  expect(JSON.stringify(await targets())).toContain(colleague)
  expect(await share()).toMatchObject({ ok: true })
  expect(await shares()).toBe(1)
})
