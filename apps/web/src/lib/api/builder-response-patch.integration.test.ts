import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { createClient } from '@beaconhs/db'
import {
  apiKeys,
  formResponses,
  formTemplateVersions,
  formTemplates,
  tenants,
} from '@beaconhs/db/schema'
import type { FormSchemaV1 } from '@beaconhs/forms-core'

vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@beaconhs/jobs/rate-limit', () => ({
  consumeRateLimit: async () => ({ allowed: true, remaining: 1, resetAt: new Date() }),
}))
import { PATCH } from '@/app/api/v1/apps/[templateKey]/responses/[id]/route'

for (const url of [process.env.DATABASE_URL, process.env.SUPERADMIN_DATABASE_URL]) {
  if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname))
    throw new Error('Builder response patch tests require an isolated localhost database')
}
const admin = createClient({ url: process.env.SUPERADMIN_DATABASE_URL })
const tenantId = randomUUID()
const templateId = randomUUID()
const versionId = randomUUID()
const schema = {
  schemaVersion: 1,
  workflow: { steps: [] },
  title: { en: 'Permit' },
  sections: [
    {
      id: 'main',
      title: { en: 'Main' },
      fields: [{ id: 'note', type: 'text', label: { en: 'Note' } }],
    },
  ],
} as unknown as FormSchemaV1

type Permissions = NonNullable<(typeof apiKeys.$inferInsert)['permissions']>

async function addResponse(fields: Partial<typeof formResponses.$inferInsert> = {}) {
  const [row] = await admin.db
    .insert(formResponses)
    .values({
      tenantId,
      templateId,
      templateVersionId: versionId,
      status: 'submitted',
      submittedAt: new Date(),
      data: { note: 'secret answer' },
      ...fields,
    })
    .returning()
  return row!.id
}
async function patch(id: string, body: object, permissions: Permissions) {
  const token = `bhs_live_${randomBytes(32).toString('base64url')}`
  await admin.db.insert(apiKeys).values({
    tenantId,
    name: 'Test',
    prefix: token.slice(0, 8),
    keyHash: createHash('sha256').update(token).digest('hex'),
    permissions,
    builderTemplateIds: [templateId],
  })
  const response = await PATCH(
    new Request(`http://localhost/api/v1/apps/permit/responses/${id}`, {
      method: 'PATCH',
      headers: {
        authorization: `Bearer ${token}`,
        'idempotency-key': randomUUID(),
        'content-type': 'application/json',
      },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ templateKey: 'permit', id }) },
  )
  return { status: response.status, text: await response.text() }
}
const EDITOR: Permissions = ['forms.response.update.own', 'forms.response.read.all']

beforeAll(async () => {
  await admin.db.insert(tenants).values({ id: tenantId, slug: tenantId, name: 'Builder patch' })
  await admin.db
    .insert(formTemplates)
    .values({ id: templateId, tenantId, key: 'permit', name: 'Permit', status: 'published' })
  await admin.db
    .insert(formTemplateVersions)
    .values({ id: versionId, tenantId, templateId, version: 1, schema, publishedAt: new Date() })
})
afterAll(async () => {
  await admin.db.delete(tenants).where(eq(tenants.id, tenantId))
  await admin.sql.end()
})

it('lets a key edit responses only when it may also read them all', async () => {
  const id = await addResponse()
  const refused = await patch(id, { fields: {} }, ['forms.response.update.own'])
  expect(refused.status).toBe(403)
  expect(refused.text).not.toContain('secret answer')
  const done = await patch(id, { fields: { note: 'new' } }, EDITOR)
  expect(done.text).toContain('"note":"new"')
  expect(done.status).toBe(200)
})
