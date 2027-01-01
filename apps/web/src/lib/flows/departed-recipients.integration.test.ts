import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
const jobs = vi.hoisted(() => ({ email: vi.fn(async () => undefined), notify: vi.fn() }))
vi.mock('@beaconhs/jobs', async (original) => ({
  ...(await original<typeof import('@beaconhs/jobs')>()),
  enqueueEmail: jobs.email,
  enqueueNotification: jobs.notify,
}))

import { eq, inArray } from 'drizzle-orm'
import { createClient, withTenant } from '@beaconhs/db'
import { incidents, people, tenants, tenantUsers, users } from '@beaconhs/db/schema'
import type { ActionData, EmailTarget } from '@beaconhs/forms-core'
import type { RequestContext } from '@beaconhs/tenant'
import { createIncidentFlowAdapter } from './adapters/incidents'
import { executeFlowPlan } from './execute-flow-plan'

const url = process.env.DATABASE_URL
const adminUrl = process.env.SUPERADMIN_DATABASE_URL
for (const value of [url, adminUrl]) {
  if (!value || !['localhost', '127.0.0.1', '::1', '[::1]'].includes(new URL(value).hostname))
    throw new Error('Recipient integration tests require an isolated localhost database')
}
const app = createClient({ url, max: 2 })
const admin = createClient({ url: adminUrl, max: 2 })
const tenantId = randomUUID()
const userId = randomUUID()
const membershipId = randomUUID()
const personId = randomUUID()
const managerId = randomUUID()
const incidentId = randomUUID()
const ctx: RequestContext = {
  tenantId,
  userId,
  membership: null,
  personId: null,
  isSuperAdmin: true,
  permissions: new Set(['*']),
  scopes: [],
  timezone: 'America/Toronto',
  locale: 'en',
  defaultLocale: 'en',
  enabledLocales: ['en'],
  localeOverride: null,
  db: (run) => withTenant(app.db, tenantId, run),
}
const submitterEmail = `${userId}@example.com`

beforeAll(async () => {
  await admin.db.insert(tenants).values({ id: tenantId, slug: tenantId, name: 'Departed' })
  await admin.db.insert(users).values({ id: userId, name: 'Sam', email: submitterEmail })
  await ctx.db(async (tx) => {
    await tx.insert(tenantUsers).values({ id: membershipId, tenantId, userId })
    await tx.insert(people).values({
      id: managerId,
      tenantId,
      firstName: 'Mo',
      lastName: 'Manager',
      email: 'manager@example.com',
    })
    await tx.insert(people).values({
      id: personId,
      tenantId,
      userId,
      firstName: 'Sam',
      lastName: 'Submitter',
      managerPersonId: managerId,
    })
    await tx.insert(incidents).values({
      id: incidentId,
      tenantId,
      reference: 'INC-1',
      type: 'near_miss',
      severity: 'no_injury',
      title: 'Spill',
      occurredAt: new Date(),
      reportedByTenantUserId: membershipId,
    })
  })
})
beforeEach(async () => {
  jobs.email.mockClear()
  values = {}
  await ctx.db(async (tx) => {
    await tx.update(tenantUsers).set({ status: 'active' }).where(eq(tenantUsers.id, membershipId))
    await tx.update(people).set({ deletedAt: null, status: 'active' })
  })
})
afterAll(async () => {
  try {
    await admin.db.delete(tenants).where(eq(tenants.id, tenantId))
    await admin.db.delete(users).where(inArray(users.id, [userId]))
  } finally {
    await app.sql.end()
    await admin.sql.end()
  }
})

let values: Record<string, unknown> = {}
async function recipients(...to: EmailTarget[]): Promise<string[]> {
  jobs.email.mockClear()
  const action: ActionData = {
    action: 'send_email',
    mode: 'inline',
    subject: 'Incident',
    bodyTemplate: 'Incident',
    to: [{ type: 'literal', email: 'office@example.com' }, ...to],
  }
  await executeFlowPlan(ctx, createIncidentFlowAdapter(ctx, incidentId), {
    flowId: randomUUID(),
    values,
    plan: { actions: [action], actionNodes: [{ nodeId: 'email', action }], gates: [] },
  })
  const [call] = jobs.email.mock.calls as unknown as [{ to: string[] }][]
  return call![0].to.filter((email) => email !== 'office@example.com')
}

it('stops emailing a submitter whose membership was suspended, but not their manager', async () => {
  const targets: EmailTarget[] = [{ type: 'submitter' }, { type: 'submitter_manager' }]
  expect(await recipients(...targets)).toEqual([submitterEmail, 'manager@example.com'])
  await ctx.db((tx) =>
    tx.update(tenantUsers).set({ status: 'suspended' }).where(eq(tenantUsers.id, membershipId)),
  )
  expect(await recipients(...targets)).toEqual(['manager@example.com'])
  expect(await recipients({ type: 'person', personId })).toEqual([])
})

it('stops emailing a deleted or inactive person named as a person or manager', async () => {
  const targets: EmailTarget[] = [
    { type: 'person', personId: managerId },
    { type: 'submitter_manager' },
  ]
  expect(await recipients(...targets)).toEqual(['manager@example.com'])
  await ctx.db((tx) =>
    tx.update(people).set({ deletedAt: new Date() }).where(eq(people.id, managerId)),
  )
  expect(await recipients(...targets)).toEqual([])
  await ctx.db((tx) =>
    tx.update(people).set({ deletedAt: null, status: 'inactive' }).where(eq(people.id, managerId)),
  )
  expect(await recipients(...targets)).toEqual([])
})

it('checks the membership also when the person has their own address', async () => {
  await ctx.db((tx) =>
    tx.update(people).set({ email: 'sam@home.example' }).where(eq(people.id, personId)),
  )
  const person: EmailTarget = { type: 'person', personId }
  const setStatus = (status: 'active' | 'invited' | 'suspended') =>
    ctx.db((tx) => tx.update(tenantUsers).set({ status }).where(eq(tenantUsers.id, membershipId)))
  expect(await recipients(person)).toEqual(['sam@home.example'])
  // Invited, not yet accepted: they got this mail before they had an account.
  await setStatus('invited')
  expect(await recipients(person)).toEqual(['sam@home.example'])
  await setStatus('suspended')
  expect(await recipients(person)).toEqual([])
})

it('emails the valid addresses and people of a record field, and skips other text', async () => {
  values = { contacts: `n/a a@, ok@example.com ${managerId} call me @ noon` }
  expect(await recipients({ type: 'field', field: 'contacts' })).toEqual([
    'manager@example.com',
    'ok@example.com',
  ])
})

it('limits the addresses one submitter types, per email and per hour', async () => {
  const flood = (prefix: string) =>
    Array.from({ length: 200 }, (_, i) => `${prefix}${i}@example.com`).join(';')
  const field: EmailTarget = { type: 'field', field: 'contacts' }
  values = { contacts: flood('a') }
  expect(await recipients(field)).toHaveLength(50)
  values = { contacts: flood('b') }
  await recipients(field)
  // The budget is spent: configured recipients still get the email.
  values = { contacts: flood('c') }
  expect(await recipients(field, { type: 'person', personId: managerId })).toEqual([
    'manager@example.com',
  ])
})

it('gives a record field that holds an account without a People record an in-app notice', async () => {
  const officeId = randomUUID()
  const officeMember = randomUUID()
  await admin.db
    .insert(users)
    .values({ id: officeId, name: 'Olu', email: `${officeId}@example.com` })
  await ctx.db((tx) =>
    tx.insert(tenantUsers).values({ id: officeMember, tenantId, userId: officeId }),
  )
  values = { contacts: officeMember }
  const action: ActionData = {
    action: 'send_email',
    channel: 'in_app',
    subject: 'Incident',
    bodyTemplate: 'Incident',
    to: [{ type: 'field', field: 'contacts' }],
  }
  jobs.notify.mockClear()
  await executeFlowPlan(ctx, createIncidentFlowAdapter(ctx, incidentId), {
    flowId: randomUUID(),
    values,
    plan: { actions: [action], actionNodes: [{ nodeId: 'note', action }], gates: [] },
  })
  expect(jobs.notify.mock.calls[0]![0]).toMatchObject({ userIds: [officeId] })
  await admin.db.delete(users).where(eq(users.id, officeId))
})
