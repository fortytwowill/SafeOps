import { randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { createClient, withTenant } from '@beaconhs/db'
import { people, tenants, tenantUsers, users } from '@beaconhs/db/schema'
import type { RequestContext } from '@beaconhs/tenant'

let ctx: RequestContext
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', () => ({
  redirect: (path: string) => {
    throw new Error(`redirect ${path}`)
  },
}))
vi.mock('@/lib/auth', () => ({ requireRequestContext: async () => ctx }))
vi.mock('@/i18n/generated.server', () => ({
  getGeneratedTranslations: async () => (id: string) => id,
  getGeneratedValueTranslations: async () => (value: string) => value,
}))
import type { ReactElement } from 'react'
import PeoplePage from './page'
import { PeopleRecordsTable } from './_records-table'

for (const url of [process.env.DATABASE_URL, process.env.SUPERADMIN_DATABASE_URL]) {
  if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname))
    throw new Error('This test requires an isolated localhost database')
}
const app = createClient({ url: process.env.DATABASE_URL })
const admin = createClient({ url: process.env.SUPERADMIN_DATABASE_URL })
const tenantId = randomUUID()
const userId = randomUUID()
const membershipId = randomUUID()

function as(...permissions: string[]) {
  ctx = {
    tenantId,
    userId,
    membership: { id: membershipId, displayName: 'U' },
    personId: null,
    isSuperAdmin: false,
    permissions: new Set(permissions),
    scopes: [],
    timezone: 'UTC',
    locale: 'en',
    defaultLocale: 'en',
    db: (run: Parameters<RequestContext['db']>[0]) => withTenant(app.db, tenantId, run),
  } as unknown as RequestContext
}

beforeAll(async () => {
  await admin.db.insert(tenants).values({ id: tenantId, slug: tenantId, name: 'People' })
  await admin.db.insert(users).values({ id: userId, name: 'U', email: `${userId}@example.com` })
  await admin.db.insert(tenantUsers).values({ id: membershipId, tenantId, userId })
})
afterAll(async () => {
  await admin.db.delete(tenants).where(eq(tenants.id, tenantId))
  await admin.db.delete(users).where(eq(users.id, userId))
  await Promise.all([app.sql.end(), admin.sql.end()])
})

type Row = { firstName: string; hireDate: string | null }
/** The rows the page hands to its table, wherever the table sits in the tree. */
function tableRows(node: unknown): Row[] | undefined {
  if (Array.isArray(node)) return node.map(tableRows).find(Boolean)
  if (!node || typeof node !== 'object' || !('props' in node)) return undefined
  const { type, props } = node as ReactElement<Record<string, unknown>>
  if (type === PeopleRecordsTable) return props.rows as Row[]
  return Object.values(props).map(tableRows).find(Boolean)
}

it('shows and sorts by hire date only for people who manage the directory', async () => {
  await admin.db.insert(people).values([
    { tenantId, firstName: 'New', lastName: 'A', hireDate: '2026-01-01' },
    { tenantId, firstName: 'Old', lastName: 'B', hireDate: '2001-01-01' },
  ])
  const directory = async () =>
    tableRows(
      await PeoplePage({ searchParams: Promise.resolve({ sort: 'hire_date', dir: 'asc' }) }),
    )!.map((row) => [row.firstName, row.hireDate])
  as('admin.org.manage', 'people.manage', 'admin.users.manage')
  expect(await directory()).toEqual([
    ['Old', '2001-01-01'],
    ['New', '2026-01-01'],
  ])
  as()
  expect(await directory()).toEqual([
    ['New', null],
    ['Old', null],
  ])
})
