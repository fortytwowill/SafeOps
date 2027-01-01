import { randomUUID } from 'node:crypto'
import { eq, inArray } from 'drizzle-orm'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { createClient, withTenant } from '@beaconhs/db'
import { emailLog, tenants, tenantUsers, users } from '@beaconhs/db/schema'
import type { RequestContext } from '@beaconhs/tenant'

vi.mock('server-only', () => ({}))
vi.mock('@/i18n/generated', () => ({ GeneratedValue: () => null }))
vi.mock('@/i18n/generated.server', () => ({
  getGeneratedValueTranslations: async () => (value: string) => value,
}))
import { RecordEmails } from './record-emails'

for (const url of [process.env.DATABASE_URL, process.env.SUPERADMIN_DATABASE_URL]) {
  if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname))
    throw new Error('Record email tests require an isolated localhost database')
}
const app = createClient({ url: process.env.DATABASE_URL })
const admin = createClient({ url: process.env.SUPERADMIN_DATABASE_URL })
const tenantId = randomUUID()
const subjectId = randomUUID()
const member = { id: randomUUID(), name: 'Colleague Name', email: `${randomUUID()}@in.test` }
const stranger = { id: randomUUID(), name: 'Stranger Name', email: `${randomUUID()}@out.test` }

/** Component types refer back to themselves; only the text matters here. */
const text = (tree: unknown) => {
  const seen = new WeakSet<object>()
  return JSON.stringify(tree, (_key, value: unknown) => {
    if (typeof value !== 'object' || value === null) return value
    if (seen.has(value)) return undefined
    seen.add(value)
    return value
  })
}

/** Everything the list hands to the page. */
async function list(canSeeAddresses: boolean) {
  const ctx = {
    tenantId,
    isSuperAdmin: false,
    permissions: new Set<string>(),
    timezone: 'UTC',
    locale: 'en',
    db: (run: Parameters<RequestContext['db']>[0]) => withTenant(app.db, tenantId, run),
  } as unknown as RequestContext
  return text(
    await RecordEmails({
      ctx,
      subjectType: 'training_class',
      subjectId,
      basePath: '/x',
      searchParams: {},
      canSeeAddresses,
    }),
  )
}

beforeAll(async () => {
  await admin.db.insert(tenants).values({ id: tenantId, slug: tenantId, name: 'Record emails' })
  await admin.db.insert(users).values([member, stranger])
  await admin.db.insert(tenantUsers).values({ tenantId, userId: member.id, status: 'active' })
  await admin.db.insert(emailLog).values({
    tenantId,
    subjectType: 'training_class',
    subjectId,
    subject: 'Class details',
    recipients: [member.email, stranger.email],
    recipientPrimary: member.email,
    fromAddr: 'noreply@app.test',
    status: 'failed',
    errorMessage: `550 no such user ${stranger.email}`,
  })
})
afterAll(async () => {
  await admin.db.delete(tenants).where(eq(tenants.id, tenantId))
  await admin.db.delete(users).where(inArray(users.id, [member.id, stranger.id]))
  await Promise.all([app.sql.end(), admin.sql.end()])
})

it.each([true, false])('names only members of the workspace (addresses: %s)', async (see) => {
  const html = await list(see)
  expect(html).toContain('Colleague Name')
  expect(html).not.toContain('Stranger Name')
})

it('keeps the answer of the mail server from people who may not see addresses', async () => {
  expect(await list(true)).toContain(`550 no such user ${stranger.email}`)
  const html = await list(false)
  expect(html).not.toContain('@')
  expect(html).toContain('Not delivered')
})
