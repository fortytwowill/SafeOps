import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import type { RequestContext } from '@beaconhs/tenant'

let current: RequestContext
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/auth', () => ({ requireRequestContext: async () => current }))
vi.mock('@beaconhs/jobs/rate-limit', () => ({
  consumeRateLimit: async () => ({ allowed: true, count: 1, remaining: 1, resetAt: new Date() }),
}))

import { eq } from 'drizzle-orm'
import { createClient, withTenant } from '@beaconhs/db'
import { apiKeys, tenants, tenantUsers, users } from '@beaconhs/db/schema'
import { authenticateApiKey } from './api/auth'
import { removeTenantMembership } from './tenant-membership-lifecycle'

const url = process.env.DATABASE_URL
const adminUrl = process.env.SUPERADMIN_DATABASE_URL
for (const value of [url, adminUrl]) {
  if (!value || !['localhost', '127.0.0.1', '::1', '[::1]'].includes(new URL(value).hostname))
    throw new Error('This test requires an isolated localhost database')
}
const app = createClient({ url, max: 2 })
const admin = createClient({ url: adminUrl, max: 2 })
const tenantId = randomUUID()
const userId = randomUUID()
const membershipId = randomUUID()

function as(...permissions: string[]): RequestContext {
  current = {
    tenantId,
    userId,
    membership: { id: membershipId, displayName: 'Member' },
    personId: null,
    isSuperAdmin: false,
    permissions: new Set(permissions),
    scopes: [],
    timezone: 'America/Toronto',
    locale: 'en',
    defaultLocale: 'en',
    enabledLocales: ['en'],
    localeOverride: null,
    db: (run) => withTenant(app.db, tenantId, run),
  }
  return current
}

beforeAll(async () => {
  await admin.db.insert(tenants).values({ id: tenantId, slug: tenantId, name: 'Test' })
  await admin.db.insert(users).values({ id: userId, name: 'U', email: `${userId}@example.com` })
  await admin.db.insert(tenantUsers).values({ id: membershipId, tenantId, userId })
})
afterAll(async () => {
  try {
    await admin.db.delete(apiKeys).where(eq(apiKeys.tenantId, tenantId))
    await admin.db.delete(tenants).where(eq(tenants.id, tenantId))
    await admin.db.delete(users).where(eq(users.id, userId))
  } finally {
    await app.sql.end()
    await admin.sql.end()
  }
})

async function createKey(createdBy: string | null) {
  const token = `bhs_live_${randomBytes(32).toString('base64url')}`
  await admin.db.insert(apiKeys).values({
    tenantId,
    name: createdBy ? 'Theirs' : 'Shared',
    keyHash: createHash('sha256').update(token).digest('hex'),
    prefix: token.slice(0, 12),
    createdBy,
  })
  return token
}
const signIn = (token: string) =>
  authenticateApiKey(
    new Request('https://app.test/api/v1', { headers: { authorization: `Bearer ${token}` } }),
  )

it('stops the API keys a removed member created, and only those', async () => {
  const theirs = await createKey(userId)
  const shared = await createKey(null)
  expect((await signIn(theirs)).key.name).toBe('Theirs')

  const ctx = as('admin.users.manage')
  const removed = await ctx.db((tx) => removeTenantMembership(tx, tenantId, membershipId))
  expect(removed).toEqual({ revokedApiKeys: ['Theirs'] })

  await expect(signIn(theirs)).rejects.toThrow('API key has been revoked')
  expect((await signIn(shared)).key.name).toBe('Shared')
})
