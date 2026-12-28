import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import type { RequestContext } from '@beaconhs/tenant'

const auth = vi.hoisted(() => ({ context: null as RequestContext | null }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/auth', () => ({ requireRequestContext: async () => auth.context }))
vi.mock('@/lib/audit', () => ({ recordAudit: vi.fn(), recordAuditInTransaction: vi.fn() }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))

import { eq } from 'drizzle-orm'
import { createClient, withTenant } from '@beaconhs/db'
import { complianceObligations, formTemplates, people, tenants, users } from '@beaconhs/db/schema'
import { createObligation, updateObligation, type ObligationInput } from './_actions'

const url = process.env.DATABASE_URL
const adminUrl = process.env.SUPERADMIN_DATABASE_URL
for (const value of [url, adminUrl]) {
  if (!value || !['localhost', '127.0.0.1'].includes(new URL(value).hostname))
    throw new Error('Obligation access tests require an isolated localhost database')
}
const app = createClient({ url, max: 2 })
const admin = createClient({ url: adminUrl, max: 2 })
const tenantId = randomUUID()
const userId = randomUUID()
const open = randomUUID()
const restricted = randomUUID()
const personId = randomUUID()

beforeAll(async () => {
  await admin.db.insert(tenants).values({ id: tenantId, slug: tenantId, name: 'Obligations' })
  await admin.db.insert(users).values({ id: userId, name: 'U', email: `${userId}@example.test` })
  await admin.db
    .insert(people)
    .values({ id: personId, tenantId, firstName: 'Pat', lastName: 'Lee' })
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
  auth.context = {
    tenantId,
    userId,
    membership: null,
    isSuperAdmin: false,
    permissions: new Set(['compliance.assign', 'compliance.manage']),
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

it('assigns only an app its author can open', async () => {
  const input = (formTemplateId: string): ObligationInput => ({
    kind: 'form',
    title: 'Weekly check',
    formTemplateId,
    audience: [{ type: 'person', entityKey: personId }],
    recurrence: { kind: 'frequency', frequency: 'week', quantity: 1 },
  })
  const refused = { ok: false, error: 'This app is not available to you' }
  expect(await createObligation(input(restricted))).toEqual(refused)
  const created = await createObligation(input(open))
  if (!created.ok) throw new Error(created.error)
  expect(await updateObligation(created.id, input(restricted))).toEqual(refused)

  // An obligation someone else made for a restricted app stays editable.
  await admin.db
    .update(complianceObligations)
    .set({ targetRef: { formTemplateId: restricted } })
    .where(eq(complianceObligations.id, created.id))
  expect(await updateObligation(created.id, input(restricted))).toMatchObject({ ok: true })
})
