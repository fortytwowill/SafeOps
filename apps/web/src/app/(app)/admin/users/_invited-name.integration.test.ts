import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import type { RequestContext } from '@beaconhs/tenant'

const auth = vi.hoisted(() => ({
  context: null as RequestContext | null,
  cookies: [] as { name: string; value: string }[],
}))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/auth', () => ({ requireRequestContext: async () => auth.context }))
vi.mock('@/i18n/generated.server', () => ({
  getGeneratedTranslations: async () => (key: string) => key,
  getGeneratedValueTranslations: async () => (value: unknown) => value,
}))
vi.mock('next/headers', () => ({
  headers: async () => new Headers(),
  cookies: async () => ({ getAll: () => auth.cookies }),
}))

import { eq, inArray } from 'drizzle-orm'
import { createClient, withTenant } from '@beaconhs/db'
import { tenants, tenantUsers, users } from '@beaconhs/db/schema'
import AdminUserDetailPage from './[id]/page'
import UsersPage from './page'

const url = process.env.DATABASE_URL
const adminUrl = process.env.SUPERADMIN_DATABASE_URL
for (const value of [url, adminUrl]) {
  if (!value || !['localhost', '127.0.0.1'].includes(new URL(value).hostname))
    throw new Error('Invited name tests require an isolated localhost database')
}
const app = createClient({ url, max: 4 })
const admin = createClient({ url: adminUrl, max: 2 })
const tenantId = randomUUID()
const userId = randomUUID()

/** Every text in the props the page renders. */
function texts(node: unknown): string[] {
  if (typeof node === 'string') return [node]
  if (Array.isArray(node)) return node.flatMap(texts)
  if (!node || typeof node !== 'object') return []
  return Object.values('props' in node ? (node.props as object) : node).flatMap(texts)
}

beforeAll(async () => {
  await admin.db.insert(tenants).values({ id: tenantId, slug: tenantId, name: 'Page' })
  await admin.db
    .insert(users)
    .values({ id: userId, name: 'Viewer', email: `${userId}@example.test` })
  auth.context = {
    tenantId,
    userId,
    membership: null,
    isSuperAdmin: false,
    permissions: new Set(['admin.users.manage']),
    scopes: [{ type: 'tenant' }],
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

it('keeps the name of an invited account private until it accepts', async () => {
  const membershipId = randomUUID()
  const email = `${randomUUID()}@example.test`
  const invited = randomUUID()
  await admin.db.insert(users).values({ id: invited, name: 'Private Name', email })
  await admin.db
    .insert(tenantUsers)
    .values({ id: membershipId, tenantId, userId: invited, status: 'invited' })
  const search = (q?: string) => Promise.resolve({ status: 'all', ...(q ? { q } : {}) })
  const shown = async () =>
    [
      await AdminUserDetailPage({
        params: Promise.resolve({ id: membershipId }),
        searchParams: Promise.resolve({}),
      }),
      await UsersPage({ searchParams: search() }),
    ].map((page) => texts(page).includes('Private Name'))
  const found = async () =>
    texts(await UsersPage({ searchParams: search('private name') })).includes(email)
  try {
    expect(await shown()).toEqual([false, false])
    expect(await found()).toBe(false)
    await admin.db
      .update(tenantUsers)
      .set({ status: 'active' })
      .where(eq(tenantUsers.id, membershipId))
    expect(await shown()).toEqual([true, true])
    expect(await found()).toBe(true)
  } finally {
    await admin.db.delete(users).where(eq(users.id, invited))
  }
})
it('sorts by the rendered display-name fallback, including invited users', async () => {
  const entries = [
    {
      name: 'Account Alpha',
      email: `${randomUUID()}@example.test`,
      displayName: 'Zulu Override',
      status: 'active',
    },
    {
      name: 'Account Zulu',
      email: `${randomUUID()}@example.test`,
      displayName: 'Alpha Override',
      status: 'active',
    },
    {
      name: 'Middle Name',
      email: `${randomUUID()}@example.test`,
      displayName: null,
      status: 'active',
    },
    {
      name: 'Private Name',
      email: `Charlie Invite ${randomUUID()}@example.test`,
      displayName: null,
      status: 'invited',
    },
  ] as const
  const userIds = entries.map(() => randomUUID())
  const membershipIds = entries.map(() => randomUUID())
  await admin.db.insert(users).values(
    entries.map((entry, index) => ({
      id: userIds[index]!,
      name: entry.name,
      email: entry.email,
    })),
  )
  await admin.db.insert(tenantUsers).values(
    entries.map((entry, index) => ({
      id: membershipIds[index]!,
      tenantId,
      userId: userIds[index]!,
      status: entry.status,
      displayName: entry.displayName,
    })),
  )
  try {
    const page = await UsersPage({
      searchParams: Promise.resolve({ status: 'all', sort: 'name', dir: 'asc' }),
    })
    const rendered = texts(page)
    const positions = ['Alpha Override', entries[3].email, 'Middle Name', 'Zulu Override'].map(
      (name) => rendered.indexOf(name),
    )
    expect(positions.every((position) => position >= 0)).toBe(true)
    expect(positions).toEqual([...positions].sort((a, b) => a - b))
  } finally {
    await admin.db.delete(tenantUsers).where(inArray(tenantUsers.id, membershipIds))
    await admin.db.delete(users).where(inArray(users.id, userIds))
  }
})
