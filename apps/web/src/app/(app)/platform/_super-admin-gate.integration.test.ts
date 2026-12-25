import { randomUUID } from 'node:crypto'
import { eq, inArray } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { Database } from '@beaconhs/db'

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0]
type Page = (props: object) => Promise<unknown>

const state = vi.hoisted(() => ({
  pools: [] as Array<{ end: () => Promise<void> }>,
  userId: '',
}))

vi.mock('@beaconhs/db', async (load) => {
  const actual = await load<typeof import('@beaconhs/db')>()
  for (const value of [process.env.DATABASE_URL, process.env.SUPERADMIN_DATABASE_URL])
    if (!value || !['localhost', '127.0.0.1', '::1', '[::1]'].includes(new URL(value).hostname))
      throw new Error('Platform gate tests require an isolated localhost database')
  const app = actual.createClient({ url: process.env.DATABASE_URL!, max: 2 })
  const admin = actual.createClient({ url: process.env.SUPERADMIN_DATABASE_URL!, max: 2 })
  state.pools.push(app.sql, admin.sql)
  return {
    ...actual,
    db: app.db,
    withSuperAdmin: async <T>(_db: Database, run: (tx: Transaction) => Promise<T>) =>
      admin.db.transaction((tx) => run(tx)),
  }
})
vi.mock('@beaconhs/auth', async (load) => ({
  ...(await load<typeof import('@beaconhs/auth')>()),
  getAuth: () => ({
    api: { getSession: async () => ({ user: { id: state.userId }, session: null }) },
  }),
}))
vi.mock('server-only', () => ({}))
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: () => undefined }),
  headers: async () => new Headers(),
}))

import { db, withSuperAdmin } from '@beaconhs/db'
import { tenants, tenantUsers, users } from '@beaconhs/db/schema'

// Found by glob, so a page added under /platform is covered without editing this.
const pages = import.meta.glob<{ default: Page }>('./**/page.tsx')

const tenantId = randomUUID()
const member = `gate-member-${tenantId}`
const operator = `gate-operator-${tenantId}`

beforeAll(async () => {
  await withSuperAdmin(db, async (tx) => {
    await tx.insert(tenants).values({ id: tenantId, slug: tenantId, name: 'Gate proof' })
    for (const [id, isSuperAdmin] of [
      [member, false],
      [operator, true],
    ] as const) {
      await tx.insert(users).values({ id, email: `${id}@example.test`, name: 'Gate', isSuperAdmin })
      await tx
        .insert(tenantUsers)
        .values({ tenantId, userId: id, displayName: 'Gate', status: 'active' })
    }
  })
})
afterAll(async () => {
  try {
    await withSuperAdmin(db, async (tx) => {
      await tx.delete(tenants).where(eq(tenants.id, tenantId))
      await tx.delete(users).where(inArray(users.id, [member, operator]))
    })
  } finally {
    await Promise.all(state.pools.map((pool) => pool.end()))
  }
})

// Calls the page alone, as a request that left the /platform layout out would.
async function render(path: string) {
  const { default: page } = await pages[path]!()
  return page({
    params: Promise.resolve({ id: randomUUID() }),
    searchParams: Promise.resolve({}),
  })
}

describe('platform pages without their layout', () => {
  it('finds the platform pages', () => {
    expect(Object.keys(pages)).toContain('./email-log/page.tsx')
  })

  it.each(Object.keys(pages))('%s turns a tenant user away', async (path) => {
    state.userId = member
    await expect(render(path)).rejects.toMatchObject({
      digest: expect.stringContaining(';/admin;'),
    })
  })

  it('still renders for a super-admin', async () => {
    state.userId = operator
    await expect(render('./email-log/page.tsx')).resolves.toBeTruthy()
  })
})
