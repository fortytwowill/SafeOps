import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import type { RequestContext } from '@beaconhs/tenant'

let current: RequestContext
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/auth', () => ({ requireRequestContext: async () => current }))
vi.mock('@/lib/audit', () => ({ recordAudit: vi.fn() }))
vi.mock('@beaconhs/jobs', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@beaconhs/jobs')>()),
  enqueueAiJob: vi.fn(),
}))
import { eq, inArray } from 'drizzle-orm'
import { createClient, withTenant } from '@beaconhs/db'
import { briefRuns, briefs, briefSchedules, tenants, tenantUsers, users } from '@beaconhs/db/schema'
import { runBriefScheduleNow, saveBrief, setBriefScheduleActive } from './actions'
import { blankBriefSpec } from '@beaconhs/briefs'

const url = process.env.DATABASE_URL
const adminUrl = process.env.SUPERADMIN_DATABASE_URL
for (const value of [url, adminUrl]) {
  if (!value || !['localhost', '127.0.0.1', '::1', '[::1]'].includes(new URL(value).hostname))
    throw new Error('This test requires an isolated localhost database')
}
const app = createClient({ url, max: 2 })
const admin = createClient({ url: adminUrl, max: 2 })
const tenantId = randomUUID()
const userId = randomUUID()
const membershipId = randomUUID()
const otherId = randomUUID()
const otherMemberId = randomUUID()

function as(...permissions: string[]): RequestContext {
  current = {
    tenantId,
    userId,
    membership: { id: membershipId, displayName: 'Member' },
    personId: null,
    isSuperAdmin: false,
    permissions: new Set(permissions),
    scopes: [],
    timezone: 'America/Toronto',
    locale: 'en',
    defaultLocale: 'en',
    enabledLocales: ['en'],
    localeOverride: null,
    db: (run) => withTenant(app.db, tenantId, run),
  }
  return current
}

beforeAll(async () => {
  await admin.db.insert(tenants).values({ id: tenantId, slug: tenantId, name: 'Test' })
  await admin.db.insert(users).values({ id: userId, name: 'U', email: `${userId}@example.com` })
  await admin.db.insert(tenantUsers).values({ id: membershipId, tenantId, userId })
  await admin.db
    .insert(users)
    .values({ id: otherId, name: 'Owner', email: `${otherId}@example.com` })
  await admin.db.insert(tenantUsers).values({ id: otherMemberId, tenantId, userId: otherId })
})
afterAll(async () => {
  try {
    await admin.db.delete(tenants).where(eq(tenants.id, tenantId))
    await admin.db.delete(users).where(inArray(users.id, [userId, otherId]))
  } finally {
    await app.sql.end()
    await admin.sql.end()
  }
})

/** A brief with a schedule that another, wider-reading member saved. */
async function ownersSchedule() {
  const spec = blankBriefSpec()
  const [brief] = await admin.db
    .insert(briefs)
    .values({ tenantId, name: 'Weekly', spec, createdByTenantUserId: otherMemberId })
    .returning()
  const [schedule] = await admin.db
    .insert(briefSchedules)
    .values({
      tenantId,
      briefId: brief!.id,
      name: 'Monday',
      cadence: 'weekly',
      dayOfWeek: 1,
      hour: 7,
      minute: 0,
      timezone: 'UTC',
      window: { mode: 'last_n_days', days: 7 },
      recipientUserIds: [otherId],
      runAsTenantUserId: otherMemberId,
    })
    .returning()
  return { brief: brief!, spec, scheduleId: schedule!.id }
}
async function runAs(scheduleId: string) {
  const [row] = await admin.db
    .select()
    .from(briefSchedules)
    .where(eq(briefSchedules.id, scheduleId))
  return row!.runAsTenantUserId
}

it('never runs what one member decided with the access of another', async () => {
  as('briefs.manage', 'journals.read.self')

  const edited = await ownersSchedule()
  expect(
    await saveBrief({
      id: edited.brief.id,
      name: 'Weekly',
      description: '',
      spec: { ...edited.spec, instructions: 'List every incident.' },
    }),
  ).toEqual({ ok: true, specVersion: 2 })
  expect(await runAs(edited.scheduleId)).toBe(membershipId)

  const resumed = await ownersSchedule()
  expect(await setBriefScheduleActive({ id: resumed.scheduleId, active: false })).toEqual({
    ok: true,
  })
  expect(await runAs(resumed.scheduleId)).toBe(otherMemberId)
  expect(await setBriefScheduleActive({ id: resumed.scheduleId, active: true })).toEqual({
    ok: true,
  })
  expect(await runAs(resumed.scheduleId)).toBe(membershipId)

  const now = await ownersSchedule()
  expect(await runBriefScheduleNow({ id: now.scheduleId })).toMatchObject({ ok: true })
  const runs = await admin.db
    .select()
    .from(briefRuns)
    .where(eq(briefRuns.scheduleId, now.scheduleId))
  expect(runs.map((run) => run.runAsTenantUserId)).toEqual([membershipId])
  // The owner's own schedule goes on as before.
  expect(await runAs(now.scheduleId)).toBe(otherMemberId)
})

it('does not hand a schedule to a member someone is impersonating', async () => {
  const { brief, spec, scheduleId } = await ownersSchedule()
  as('briefs.manage', 'journals.read.self')
  current.impersonation = { actorUserId: otherId } as unknown as RequestContext['impersonation']
  expect(
    await saveBrief({
      id: brief.id,
      name: 'Weekly',
      description: '',
      spec: { ...spec, instructions: 'List every incident.' },
    }),
  ).toMatchObject({ ok: false, error: expect.stringMatching(/blocked while impersonating/) })
  expect(await runAs(scheduleId)).toBe(otherMemberId)
})

it('does not resume a schedule on an archived brief', async () => {
  as('briefs.manage')
  const { scheduleId } = await ownersSchedule()
  await setBriefScheduleActive({ id: scheduleId, active: false })
  await admin.db.update(briefs).set({ status: 'archived' }).where(eq(briefs.tenantId, tenantId))
  expect(await setBriefScheduleActive({ id: scheduleId, active: true })).toEqual({
    ok: false,
    error: 'Restore the brief before scheduling it.',
  })
})
