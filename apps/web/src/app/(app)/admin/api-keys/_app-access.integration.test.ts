import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import type { RequestContext } from '@beaconhs/tenant'

const auth = vi.hoisted(() => ({ context: null as RequestContext | null }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/auth', () => ({ requireRequestContext: async () => auth.context }))
vi.mock('@/lib/audit', () => ({ recordAudit: vi.fn(), recordAuditInTransaction: vi.fn() }))
vi.mock('@/i18n/generated.server', () => ({
  getGeneratedTranslations: async () => (key: string) => key,
  getGeneratedValueTranslations: async () => (value: unknown) => value,
}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/headers', () => ({
  headers: async () => new Headers(),
  cookies: async () => ({ set: vi.fn(), getAll: () => [] }),
}))
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('not found')
  },
  redirect: (href: string) => {
    throw new Error(decodeURIComponent(href))
  },
}))

import { eq } from 'drizzle-orm'
import { createClient, withTenant } from '@beaconhs/db'
import { apiKeys, formTemplates, tenants, users } from '@beaconhs/db/schema'
import { createApiKey, updateApiKey } from './_actions'
import ApiKeyEditPage from './[id]/page'
import ApiKeysPage from './page'

const url = process.env.DATABASE_URL
const adminUrl = process.env.SUPERADMIN_DATABASE_URL
for (const value of [url, adminUrl]) {
  if (!value || !['localhost', '127.0.0.1'].includes(new URL(value).hostname))
    throw new Error('API key tests require an isolated localhost database')
}
const app = createClient({ url, max: 4 })
const admin = createClient({ url: adminUrl, max: 2 })
const tenantId = randomUUID()
const userId = randomUUID()
const open = randomUUID()
const restricted = randomUUID()
const keyId = randomUUID()

beforeAll(async () => {
  await admin.db.insert(tenants).values({ id: tenantId, slug: tenantId, name: 'Keys' })
  await admin.db.insert(users).values({ id: userId, name: 'U', email: `${userId}@example.test` })
  await admin.db.insert(formTemplates).values([
    { id: open, tenantId, key: 'open', name: 'Open app', status: 'published' },
    {
      id: restricted,
      tenantId,
      key: 'medical',
      name: 'Medical app',
      status: 'published',
      allowedRoles: ['nurse'],
    },
  ])
  await admin.db.insert(apiKeys).values({
    id: keyId,
    tenantId,
    name: 'Clinic sync',
    keyHash: keyId,
    prefix: 'bhs_live_xyz',
    permissions: ['documents.read'],
    builderTemplateIds: [restricted],
  })
  auth.context = {
    tenantId,
    userId,
    membership: null,
    isSuperAdmin: false,
    permissions: new Set(['admin.api-keys.manage', 'documents.read']),
    scopes: [{ type: 'tenant' }],
    db: (run: never) => withTenant(app.db, tenantId, run),
  } as unknown as RequestContext
})
afterAll(async () => {
  await admin.db.delete(tenants).where(eq(tenants.id, tenantId))
  await admin.db.delete(users).where(eq(users.id, userId))
  await app.sql.end()
  await admin.sql.end()
})

const form = (apps: string[], id?: string) => {
  const data = new FormData()
  data.set('name', 'Key')
  data.set('permissions', 'documents.read')
  if (id) data.set('id', id)
  for (const app of apps) data.append('builderTemplateIds', app)
  return data
}
const appsOf = async (id: string) =>
  (await admin.db.select().from(apiKeys).where(eq(apiKeys.id, id)))[0]!.builderTemplateIds
/** Every text in the props the page renders. */
function texts(node: unknown): string[] {
  if (typeof node === 'string') return [node]
  if (Array.isArray(node)) return node.flatMap(texts)
  if (!node || typeof node !== 'object') return []
  return 'props' in node ? Object.values(node.props as object).flatMap(texts) : []
}

it('gives a key only apps its author can open', async () => {
  await expect(createApiKey(form([open, restricted]))).rejects.toThrow('no longer available')
  await createApiKey(form([open]))
  const listed = texts(await ApiKeysPage({ searchParams: Promise.resolve({}) }))
  expect(listed).toContain('Open app')
  expect(listed).not.toContain('Medical app')
})

it('keeps the apps a key already has when someone else edits it', async () => {
  const page = await ApiKeyEditPage({
    params: Promise.resolve({ id: keyId }),
    searchParams: Promise.resolve({}),
  })
  expect(texts(page)).toEqual(expect.arrayContaining(['Open app', 'Medical app']))
  await updateApiKey(form([open, restricted], keyId)).catch((error: Error) =>
    expect(error.message).not.toContain('error='),
  )
  expect((await appsOf(keyId)).sort()).toEqual([open, restricted].sort())
  await updateApiKey(form([open], keyId)).catch(() => {})
  await expect(updateApiKey(form([open, restricted], keyId))).rejects.toThrow('no longer available')
})
