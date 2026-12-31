import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import type { Database } from '@beaconhs/db'

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0]
const state = vi.hoisted(() => ({
  pools: [] as Array<{ end: () => Promise<void> }>,
  jobs: [] as { queue: string; data: { tenantId?: string } }[],
}))
vi.mock('@beaconhs/db', async (load) => {
  const actual = await load<typeof import('@beaconhs/db')>()
  for (const value of [process.env.DATABASE_URL, process.env.SUPERADMIN_DATABASE_URL])
    if (!value || !['localhost', '127.0.0.1', '::1', '[::1]'].includes(new URL(value).hostname))
      throw new Error('This test requires an isolated localhost database')
  const app = actual.createClient({ url: process.env.DATABASE_URL!, max: 2 })
  const admin = actual.createClient({ url: process.env.SUPERADMIN_DATABASE_URL!, max: 2 })
  state.pools.push(app.sql, admin.sql)
  return {
    ...actual,
    db: app.db,
    withSuperAdmin: async <T>(_db: Database, run: (tx: Transaction) => Promise<T>) =>
      admin.db.transaction((tx) => run(tx)),
  }
})
// Only Redis is replaced; the real enqueue validation still runs.
vi.mock('bullmq', async (load) => ({
  ...(await load<typeof import('bullmq')>()),
  Queue: class {
    constructor(private queue: string) {}
    async add(_name: string, data: { tenantId?: string }) {
      state.jobs.push({ queue: this.queue, data })
    }
  },
}))
const refused = vi.hoisted(() => new Set<string>())
vi.mock('@beaconhs/reports/server', async (load) => {
  const actual = await load<typeof import('@beaconhs/reports/server')>()
  return {
    ...actual,
    claimBeaconReportRun: async (...args: Parameters<typeof actual.claimBeaconReportRun>) => {
      const run = await actual.claimBeaconReportRun(...args)
      if (refused.has(args[1].scheduleId)) throw new Error('Claim refused')
      return run
    },
  }
})

import { eq, inArray } from 'drizzle-orm'
import { db, withSuperAdmin } from '@beaconhs/db'
import {
  reportDefinitions,
  reportRuns,
  reportSchedules,
  tenants,
  tenantUsers,
  users,
} from '@beaconhs/db/schema'
import { scanReportSchedules } from './report-scheduler'

const tenantIds = [randomUUID(), randomUUID()]
const userId = randomUUID()
const now = new Date('2026-12-02T14:00:00Z')

beforeAll(async () => {
  await withSuperAdmin(db, async (tx) => {
    await tx.insert(tenants).values(tenantIds.map((id) => ({ id, slug: id, name: 'Reports' })))
    await tx.insert(users).values({ id: userId, name: 'U', email: `${userId}@example.com` })
    // The membership shares its tenant's id, so a schedule can name it directly.
    await tx.insert(tenantUsers).values(tenantIds.map((id) => ({ id, tenantId: id, userId })))
  })
})
afterAll(async () => {
  await withSuperAdmin(db, async (tx) => {
    await tx.delete(tenants).where(inArray(tenants.id, tenantIds))
    await tx.delete(users).where(eq(users.id, userId))
  })
  await Promise.all(state.pools.map((pool) => pool.end()))
})

/** A due schedule; the first one given is the oldest, so it is claimed first. */
async function schedule(
  tenantId: string,
  minutesOverdue: number,
  values: Partial<typeof reportSchedules.$inferInsert> = {},
) {
  return withSuperAdmin(db, async (tx) => {
    const [definition] = await tx
      .insert(reportDefinitions)
      .values({
        tenantId,
        slug: randomUUID(),
        name: 'Report',
        category: 'general',
        query: {} as never,
        layout: {} as never,
      })
      .returning()
    const [row] = await tx
      .insert(reportSchedules)
      .values({
        tenantId,
        definitionId: definition!.id,
        name: 'Schedule',
        cadence: 'daily',
        hour: 8,
        minute: 0,
        runAsTenantUserId: tenantId,
        nextRunAt: new Date(now.getTime() - minutesOverdue * 60_000),
        ...values,
      })
      .returning()
    return row!.id
  })
}

async function outcome(id: string) {
  return withSuperAdmin(db, async (tx) => {
    const [row] = await tx.select().from(reportSchedules).where(eq(reportSchedules.id, id))
    const runs = await tx.select().from(reportRuns).where(eq(reportRuns.scheduleId, id))
    return { active: row!.active, nextRunAt: row!.nextRunAt, runs: runs.length }
  })
}

it('claims the other schedules when one has no next run within ten years', async () => {
  // The web action accepts an interval of up to 999 weeks.
  const endless = await schedule(tenantIds[0]!, 60, {
    cadence: 'weekly',
    dayOfWeek: 3,
    repeatEvery: 999,
    startsOn: '2026-12-02',
  })
  const healthy = await schedule(tenantIds[1]!, 5)
  await scanReportSchedules(now)
  expect(await outcome(endless)).toEqual({ active: false, nextRunAt: null, runs: 1 })
  expect(await outcome(healthy)).toMatchObject({ active: true, runs: 1 })
  expect(
    state.jobs.filter(({ data }) => tenantIds.some((id) => id === data.tenantId)),
  ).toHaveLength(2)
})

it('undoes and postpones only the schedule whose claim fails', async () => {
  const broken = await schedule(tenantIds[0]!, 60)
  const healthy = await schedule(tenantIds[1]!, 5)
  refused.add(broken)
  await scanReportSchedules(now)
  expect(await outcome(broken)).toEqual({
    active: true,
    nextRunAt: new Date(now.getTime() + 60 * 60_000),
    runs: 0,
  })
  expect(await outcome(healthy)).toMatchObject({ active: true, runs: 1 })
})
