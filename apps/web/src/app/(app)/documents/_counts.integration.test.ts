import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import type { RequestContext } from '@beaconhs/tenant'
const auth = vi.hoisted(() => ({ context: null as RequestContext | null }))
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/auth', () => ({ requireRequestContext: async () => auth.context }))
vi.mock('@/i18n/generated', () => ({
  GeneratedText: () => null,
  GeneratedValue: () => null,
  EnumLabel: () => null,
}))
vi.mock('@/i18n/generated.server', () => ({
  getGeneratedTranslations: async () => (key: string) => key,
  getGeneratedValueTranslations: async () => (key: string) => key,
  getEnumLabels: async () => (key: string) => key,
}))
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NOT_FOUND')
  },
  redirect: vi.fn(),
}))
import { eq } from 'drizzle-orm'
import { createClient, withTenant } from '@beaconhs/db'
import { documentCategories, documents, tenants, tenantUsers, users } from '@beaconhs/db/schema'
import DocumentsPage from './page'

const url = process.env.DATABASE_URL,
  adminUrl = process.env.SUPERADMIN_DATABASE_URL
for (const value of [url, adminUrl]) {
  if (!value || !['localhost', '127.0.0.1'].includes(new URL(value).hostname))
    throw new Error('Document counts tests require an isolated localhost database')
}
const app = createClient({ url, max: 2 }),
  admin = createClient({ url: adminUrl, max: 2 })
const tenantId = randomUUID(),
  userId = randomUUID(),
  memberId = randomUUID()
const categoryId = randomUUID()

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
  await admin.db.insert(tenants).values({ id: tenantId, slug: tenantId, name: 'Document counts' })
  await admin.db.insert(users).values({ id: userId, name: 'M', email: `${userId}@example.test` })
  await admin.db.insert(tenantUsers).values({ id: memberId, tenantId, userId })
  await admin.db.insert(documentCategories).values({ id: categoryId, tenantId, name: 'Policies' })
  await admin.db.insert(documents).values(
    (['published', 'draft', 'archived'] as const).map((status) => ({
      tenantId,
      key: status,
      title: status,
      status,
      categoryId,
    })),
  )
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

/** The count on the Policies filter chip of the rendered page. */
async function shownCount(node: unknown): Promise<number | undefined> {
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = await shownCount(child)
      if (found !== undefined) return found
    }
    return undefined
  }
  if (!node || typeof node !== 'object') return undefined
  const { value, count, props } = node as { value?: unknown; count?: number; props?: object }
  if (value === categoryId) return count
  return props ? shownCount(Object.values(props)) : undefined
}

it('counts only published documents for a reader', async () => {
  const page = () => DocumentsPage({ searchParams: Promise.resolve({}) })
  signIn('documents.read')
  expect(await shownCount(await page())).toBe(1)
  signIn('documents.manage')
  expect(await shownCount(await page())).toBe(3)
})
