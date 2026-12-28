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

import { eq } from 'drizzle-orm'
import { createClient, withTenant } from '@beaconhs/db'
import {
  formResponses,
  formTemplates,
  formTemplateVersions,
  tenants,
  users,
} from '@beaconhs/db/schema'
import ExportHubPage from './page'

const url = process.env.DATABASE_URL
const adminUrl = process.env.SUPERADMIN_DATABASE_URL
for (const value of [url, adminUrl]) {
  if (!value || !['localhost', '127.0.0.1'].includes(new URL(value).hostname))
    throw new Error('Export page tests require an isolated localhost database')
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
    permissions: new Set([
      'admin.data.export',
      'forms.response.read.self',
      'forms.response.read.all',
    ]),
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

it('counts live responses of an app only', async () => {
  const add = async (name: string, deleted: boolean[]) => {
    const templateId = randomUUID()
    const versionId = randomUUID()
    await admin.db
      .insert(formTemplates)
      .values({ id: templateId, tenantId, key: name, name, status: 'published' })
    await admin.db.insert(formTemplateVersions).values({
      id: versionId,
      tenantId,
      templateId,
      version: 1,
      schema: { schemaVersion: 1, title: { en: name }, sections: [], workflow: { steps: [] } },
    } as never)
    await admin.db.insert(formResponses).values(
      deleted.map((gone) => ({
        tenantId,
        templateId,
        templateVersionId: versionId,
        deletedAt: gone ? new Date() : null,
      })),
    )
  }
  await add('Permits', [false, true, true])
  await add('Emptied', [true])
  const page = texts(
    await ExportHubPage({
      searchParams: Promise.resolve({ group: 'Builder apps', perPage: '100' }),
    }),
  ).join('\n')
  expect(page).toContain('Permits')
  expect(page).toContain('1 visible response for this')
  expect(page).not.toContain('Emptied')
})
