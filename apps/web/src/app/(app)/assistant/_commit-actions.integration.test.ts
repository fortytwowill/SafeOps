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
import { correctiveActions, incidents, tenants, tenantUsers, users } from '@beaconhs/db/schema'
import { signProposal, type CaPreview, type IncidentPreview } from '@/lib/assistant/proposals'
import { commitCorrectiveAction, commitIncident } from './_commit-actions'

const url = process.env.DATABASE_URL
const adminUrl = process.env.SUPERADMIN_DATABASE_URL
for (const value of [url, adminUrl]) {
  if (!value || !['localhost', '127.0.0.1'].includes(new URL(value).hostname))
    throw new Error('Assistant commit tests require an isolated localhost database')
}
const app = createClient({ url, max: 2 })
const admin = createClient({ url: adminUrl, max: 2 })
const tenantId = randomUUID()
const userId = randomUUID()
const memberId = randomUUID()
const incidentId = randomUUID()

beforeAll(async () => {
  await admin.db.insert(tenants).values({ id: tenantId, slug: tenantId, name: 'Commit' })
  await admin.db.insert(users).values({ id: userId, name: 'U', email: `${userId}@example.test` })
  await admin.db.insert(tenantUsers).values({ id: memberId, tenantId, userId, status: 'active' })
  await admin.db.insert(incidents).values({
    id: incidentId,
    tenantId,
    reference: 'INC-1',
    title: 'Confidential',
    type: 'near_miss',
    severity: 'first_aid_only',
    occurredAt: new Date(),
  } as never)
})
afterAll(async () => {
  await admin.db.delete(tenants).where(eq(tenants.id, tenantId))
  await admin.db.delete(users).where(eq(users.id, userId))
  await app.sql.end()
  await admin.sql.end()
})

function signIn(...permissions: string[]) {
  auth.context = {
    tenantId,
    userId,
    membership: { id: memberId, displayName: 'U' },
    personId: null,
    isSuperAdmin: false,
    permissions: new Set(['ca.create', ...permissions]),
    scopes: [{ type: 'tenant' }],
    timezone: 'UTC',
    locale: 'en',
    db: (run: never) => withTenant(app.db, tenantId, run),
  } as unknown as RequestContext
  return auth.context
}

it('links a drafted action only to an incident the member can still read', async () => {
  const preview: CaPreview = {
    title: 'Fix the guard',
    description: null,
    severity: 'medium',
    source: 'incident',
    sourceEntityType: 'incident',
    sourceEntityId: incidentId,
    siteOrgUnitId: null,
    dueOn: null,
  } as CaPreview
  const commit = (ctx: RequestContext) =>
    commitCorrectiveAction({
      preview,
      confirmToken: signProposal('create_corrective_action', preview, ctx),
    })
  expect(await commit(signIn('incidents.read.self'))).toEqual({
    ok: false,
    error: 'The linked incident is no longer accessible.',
  })
  expect(await commit(signIn('incidents.read.all'))).toMatchObject({ ok: true })
  const created = await admin.db
    .select()
    .from(correctiveActions)
    .where(eq(correctiveActions.tenantId, tenantId))
  expect(created).toHaveLength(1)
})

it('applies each proposal once, including concurrent retries', async () => {
  const ctx = signIn('incidents.create')
  const ca: CaPreview = {
    title: `Concurrent guard ${randomUUID()}`,
    description: null,
    severity: 'medium',
    source: 'observation',
    sourceEntityType: null,
    sourceEntityId: null,
    siteOrgUnitId: null,
    dueOn: null,
  } as CaPreview
  const caToken = signProposal('create_corrective_action', ca, ctx)
  const [firstCa, secondCa] = await Promise.all([
    commitCorrectiveAction({ preview: ca, confirmToken: caToken }),
    commitCorrectiveAction({ preview: ca, confirmToken: caToken }),
  ])
  if (!firstCa.ok || !secondCa.ok) throw new Error('Concurrent corrective-action proposal failed')
  expect(firstCa.id).toBe(secondCa.id)
  expect(
    await admin.db.select().from(correctiveActions).where(eq(correctiveActions.title, ca.title)),
  ).toHaveLength(1)

  const incident: IncidentPreview = {
    title: `Concurrent incident ${randomUUID()}`,
    description: null,
    type: 'near_miss',
    severity: 'no_injury',
    occurredAt: new Date().toISOString(),
    location: null,
  }
  const incidentToken = signProposal('create_incident', incident, ctx)
  const [firstIncident, secondIncident] = await Promise.all([
    commitIncident({ preview: incident, confirmToken: incidentToken }),
    commitIncident({ preview: incident, confirmToken: incidentToken }),
  ])
  if (!firstIncident.ok || !secondIncident.ok)
    throw new Error('Concurrent incident proposal failed')
  expect(firstIncident.id).toBe(secondIncident.id)
  expect(
    await admin.db.select().from(incidents).where(eq(incidents.title, incident.title)),
  ).toHaveLength(1)
})

it('stores super-admin assistant writes without the synthetic membership id', async () => {
  auth.context = {
    tenantId,
    userId,
    membership: { id: 'super-admin', displayName: 'Super Admin' },
    personId: null,
    isSuperAdmin: true,
    permissions: new Set(['ca.create', 'incidents.create']),
    scopes: [{ type: 'tenant' }],
    timezone: 'UTC',
    locale: 'en',
    db: (run: never) => withTenant(app.db, tenantId, run),
  } as unknown as RequestContext
  const ca: CaPreview = {
    title: 'Super-admin guard gap',
    description: null,
    severity: 'medium',
    source: 'observation',
    sourceEntityType: null,
    sourceEntityId: null,
    siteOrgUnitId: null,
    dueOn: null,
  } as CaPreview
  expect(
    await commitCorrectiveAction({
      preview: ca,
      confirmToken: signProposal('create_corrective_action', ca, auth.context),
    }),
  ).toMatchObject({ ok: true })
  const [createdCa] = await admin.db
    .select()
    .from(correctiveActions)
    .where(eq(correctiveActions.title, ca.title))
  expect(createdCa).toMatchObject({ assignedByTenantUserId: null, ownerTenantUserId: null })

  const incident: IncidentPreview = {
    title: 'Super-admin incident',
    description: null,
    type: 'near_miss',
    severity: 'no_injury',
    occurredAt: new Date().toISOString(),
    location: null,
  }
  expect(
    await commitIncident({
      preview: incident,
      confirmToken: signProposal('create_incident', incident, auth.context),
    }),
  ).toMatchObject({ ok: true })
  const [createdIncident] = await admin.db
    .select()
    .from(incidents)
    .where(eq(incidents.title, incident.title))
  expect(createdIncident?.reportedByTenantUserId).toBeNull()
})
