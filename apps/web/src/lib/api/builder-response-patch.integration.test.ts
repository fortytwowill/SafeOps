import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { eq, like } from 'drizzle-orm'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { createClient } from '@beaconhs/db'
import {
  apiKeys,
  formResponseParticipants,
  formResponses,
  formTemplateVersions,
  formTemplates,
  hazidAssessments,
  orgUnits,
  people,
  tenants,
  tenantUsers,
  users,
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
      fields: [
        { id: 'note', type: 'text', label: { en: 'Note' } },
        { id: 'lead', type: 'person_picker', label: { en: 'Lead' } },
        { id: 'site', type: 'site_picker', label: { en: 'Site' } },
      ],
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
async function patch(id: string, body: object, permissions: Permissions, createdBy?: string) {
  const token = `bhs_live_${randomBytes(32).toString('base64url')}`
  await admin.db.insert(apiKeys).values({
    tenantId,
    name: 'Test',
    prefix: token.slice(0, 8),
    keyHash: createHash('sha256').update(token).digest('hex'),
    permissions,
    builderTemplateIds: [templateId],
    createdBy,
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
/** A member with a person record of their own. */
async function addMember(firstName: string) {
  const [userId, memberId, personId] = [randomUUID(), randomUUID(), randomUUID()]
  await admin.db
    .insert(users)
    .values({ id: userId, name: firstName, email: `${firstName}@${tenantId}.test` })
  await admin.db.insert(tenantUsers).values({ id: memberId, tenantId, userId, status: 'active' })
  await admin.db.insert(people).values({ id: personId, tenantId, userId, firstName, lastName: 'T' })
  return { userId, memberId, personId }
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
  await admin.db.delete(users).where(like(users.email, `%@${tenantId}.test`))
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

it('keeps the person who submitted the response, not the creator of the key', async () => {
  const submitter = await addMember('submitter')
  const keyCreator = await addMember('creator')
  const submitters = async (id: string) =>
    (
      await admin.db
        .select({ personId: formResponseParticipants.personId })
        .from(formResponseParticipants)
        .where(eq(formResponseParticipants.responseId, id))
    ).map((row) => row.personId)

  const own = await addResponse({ submittedBy: submitter.memberId })
  expect((await patch(own, { fields: {} }, EDITOR, keyCreator.userId)).status).toBe(200)
  expect(await submitters(own)).toEqual([submitter.personId])

  const byApi = await addResponse()
  expect((await patch(byApi, { fields: {} }, EDITOR, keyCreator.userId)).status).toBe(200)
  expect(await submitters(byApi)).toEqual([])
})

it('accepts only people and locations that can be used, but keeps those already there', async () => {
  const former = await addMember('former')
  await admin.db.update(people).set({ status: 'terminated' }).where(eq(people.id, former.personId))
  const [customer] = await admin.db
    .insert(orgUnits)
    .values({ tenantId, level: 'customer', name: 'Client' })
    .returning()
  const id = await addResponse()
  for (const fields of [
    { lead: randomUUID() },
    { lead: former.personId },
    { site: randomUUID() },
    { site: customer!.id },
  ]) {
    const refused = await patch(id, { fields }, EDITOR)
    expect(refused.status).toBe(400)
    expect(refused.text).toContain('in this workspace')
  }
  const old = await addResponse({ data: { note: 'a', lead: former.personId } })
  expect((await patch(old, { fields: { note: 'b' } }, EDITOR)).status).toBe(200)
})

it('keeps the site of a response that belongs to a hazard assessment', async () => {
  const [first, second] = await admin.db
    .insert(orgUnits)
    .values([
      { tenantId, level: 'site', name: 'One' },
      { tenantId, level: 'site', name: 'Two' },
    ])
    .returning()
  const [assessment] = await admin.db
    .insert(hazidAssessments)
    .values({ tenantId, reference: 'HA-1', occurredAt: new Date(), siteOrgUnitId: first!.id })
    .returning()
  const id = await addResponse({
    siteOrgUnitId: first!.id,
    sourceEntityType: 'hazid_assessment',
    sourceEntityId: assessment!.id,
  })
  expect((await patch(id, { siteOrgUnitId: second!.id }, EDITOR)).status).toBe(400)
  expect((await patch(id, { siteOrgUnitId: first!.id }, EDITOR)).status).toBe(200)
})
