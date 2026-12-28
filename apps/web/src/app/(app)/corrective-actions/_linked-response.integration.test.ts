import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import type { RequestContext } from '@beaconhs/tenant'

const auth = vi.hoisted(() => ({ context: null as RequestContext | null }))
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', async (original) => ({
  ...(await original<object>()),
  redirect: vi.fn(),
}))
vi.mock('next/headers', () => ({
  headers: async () => new Headers(),
  cookies: async () => ({ getAll: () => [], get: () => undefined }),
}))
vi.mock('@/lib/auth', () => ({ requireRequestContext: async () => auth.context }))
vi.mock('@/i18n/generated.server', () => ({
  getGeneratedTranslations: async () => (key: string) => key,
  getGeneratedValueTranslations: async () => (value: unknown) => value,
  getEnumLabels: async () => (value: string) => value,
}))

import { eq } from 'drizzle-orm'
import { createClient, withTenant } from '@beaconhs/db'
import {
  correctiveActions,
  formResponses,
  formTemplateVersions,
  formTemplates,
  tenantUsers,
  tenants,
  users,
} from '@beaconhs/db/schema'
import { createCorrectiveAction } from './_actions'

const url = process.env.DATABASE_URL
const adminUrl = process.env.SUPERADMIN_DATABASE_URL
for (const value of [url, adminUrl]) {
  if (!value || !['localhost', '127.0.0.1'].includes(new URL(value).hostname))
    throw new Error('Corrective action tests require an isolated localhost database')
}
const app = createClient({ url, max: 4 })
const admin = createClient({ url: adminUrl, max: 2 })
const tenantId = randomUUID()
const userId = randomUUID()
const memberId = randomUUID()
const caId = randomUUID()

beforeAll(async () => {
  await admin.db.insert(tenants).values({ id: tenantId, slug: tenantId, name: 'Actions' })
  await admin.db.insert(users).values({ id: userId, name: 'U', email: `${userId}@example.test` })
  await admin.db.insert(tenantUsers).values({ id: memberId, tenantId, userId, status: 'active' })
  await admin.db.insert(correctiveActions).values({
    id: caId,
    tenantId,
    reference: 'CA-1',
    title: 'Fix the guard',
    source: 'observation',
    severity: 'low',
    ownerTenantUserId: memberId,
    verificationRequired: true,
  })
  auth.context = {
    tenantId,
    userId,
    membership: { id: memberId, displayName: 'U' },
    personId: null,
    isSuperAdmin: false,
    permissions: new Set(['ca.create', 'forms.response.read.self']),
    scopes: [],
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

it('links a new action only to a live form response its author can open', async () => {
  const open = randomUUID()
  const restricted = randomUUID()
  const versions = { [open]: randomUUID(), [restricted]: randomUUID() }
  await admin.db.insert(formTemplates).values([
    { id: open, tenantId, key: 'open', name: 'Open', status: 'published' },
    {
      id: restricted,
      tenantId,
      key: 'medical',
      name: 'Medical',
      status: 'published',
      allowedRoles: ['nurse'],
    },
  ])
  await admin.db.insert(formTemplateVersions).values(
    [open, restricted].map((templateId) => ({
      id: versions[templateId]!,
      tenantId,
      templateId,
      version: 1,
      schema: { schemaVersion: 1, title: { en: 'App' }, sections: [] } as never,
    })),
  )
  const response = async (templateId: string, more: object) => {
    const id = randomUUID()
    await admin.db.insert(formResponses).values({
      id,
      tenantId,
      templateId,
      templateVersionId: versions[templateId]!,
      status: 'submitted',
      data: {},
      ...more,
    })
    return id
  }
  const create = (sourceEntityId: string) => {
    const form = new FormData()
    for (const [key, value] of Object.entries({
      title: 'Follow up',
      sourceEntityType: 'form_response',
      sourceEntityId,
    }))
      form.set(key, value)
    return createCorrectiveAction(form)
  }
  const refused = 'The linked source record could not be found.'

  await expect(create(await response(open, {}))).rejects.toThrow(refused)
  await expect(
    create(await response(open, { submittedBy: memberId, deletedAt: new Date() })),
  ).rejects.toThrow(refused)
  await expect(create(await response(restricted, { submittedBy: memberId }))).rejects.toThrow(
    refused,
  )
  const own = await response(open, { submittedBy: memberId })
  await create(own)
  const linked = await admin.db
    .select({ id: correctiveActions.sourceFormResponseId })
    .from(correctiveActions)
    .where(eq(correctiveActions.sourceEntityType, 'form_response'))
  expect(linked.map((row) => row.id)).toContain(own)
})
