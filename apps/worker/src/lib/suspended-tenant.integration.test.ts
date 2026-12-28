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

import { eq, inArray } from 'drizzle-orm'
import { db, withSuperAdmin } from '@beaconhs/db'
import {
  briefRuns,
  briefs,
  briefSchedules,
  formAutomations,
  syncConnections,
  tenants,
  tenantUsers,
  users,
} from '@beaconhs/db/schema'
import { scanBriefSchedules } from './brief-scheduler'
import { resolveRunAsContext } from './run-as-context'
import { scanScheduledFlows } from './scheduled-flow-runner'
import { scanSyncConnections } from './sync-scanner'

const ids = { active: randomUUID(), suspended: randomUUID(), archived: randomUUID() }
const tenantIds: string[] = Object.values(ids)
const userId = randomUUID()
const now = new Date('2026-12-02T14:00:00Z')

beforeAll(async () => {
  await withSuperAdmin(db, async (tx) => {
    for (const [status, id] of Object.entries(ids))
      await tx
        .insert(tenants)
        .values({ id, slug: id, name: status, status: status as keyof typeof ids })
    await tx.insert(users).values({ id: userId, name: 'U', email: `${userId}@example.com` })
    await tx.insert(tenantUsers).values(tenantIds.map((id) => ({ id, tenantId: id, userId })))
    await tx.insert(syncConnections).values(
      tenantIds.map((tenantId) => ({
        tenantId,
        connectorKey: 'test',
        name: 'Sync',
        enabled: true,
        schedule: '5min',
      })),
    )
    await tx.insert(briefs).values(
      tenantIds.map((id) => ({
        id,
        tenantId: id,
        name: 'Daily brief',
        spec: {
          version: 1 as const,
          sources: [],
          instructions: '',
          sections: [],
          targetWords: 100,
          tier: 'fast' as const,
          emptyPolicy: 'send_notice' as const,
          compareWithPrevious: false,
        },
      })),
    )
    await tx.insert(briefSchedules).values(
      tenantIds.map((id) => ({
        tenantId: id,
        briefId: id,
        name: 'Daily',
        cadence: 'daily' as const,
        hour: 8,
        minute: 0,
        window: { mode: 'previous_day' as const },
        runAsTenantUserId: id,
        nextRunAt: now,
      })),
    )
    await tx.insert(formAutomations).values(
      tenantIds.map((tenantId) => ({
        tenantId,
        subjectType: 'module' as const,
        subjectKey: 'journals',
        name: 'Every minute',
        enabled: true,
        createdAt: new Date(now.getTime() - 3_600_000),
        graph: {
          schemaVersion: 1 as const,
          nodes: [
            {
              id: 'trigger',
              position: { x: 0, y: 0 },
              data: {
                kind: 'trigger' as const,
                trigger: { trigger: 'scheduled' as const, cron: '* * * * *' },
              },
            },
          ],
          edges: [],
        },
      })),
    )
  })
})
afterAll(async () => {
  await withSuperAdmin(db, async (tx) => {
    await tx.delete(briefs).where(inArray(briefs.tenantId, tenantIds))
    await tx.delete(tenants).where(inArray(tenants.id, tenantIds))
    await tx.delete(users).where(eq(users.id, userId))
  })
  await Promise.all(state.pools.map((pool) => pool.end()))
})

it('queues scheduled syncs for active tenants only', async () => {
  state.jobs.length = 0
  await scanSyncConnections(now)
  const queued = state.jobs.map((job) => job.data.tenantId).filter((id) => tenantIds.includes(id!))
  expect(queued).toEqual([ids.active])
})

it('starts scheduled briefs for active tenants only', async () => {
  await scanBriefSchedules(now)
  const runs = await withSuperAdmin(db, (tx) =>
    tx
      .select({ tenantId: briefRuns.tenantId })
      .from(briefRuns)
      .where(inArray(briefRuns.tenantId, tenantIds)),
  )
  expect(runs).toEqual([{ tenantId: ids.active }])
})

it('runs scheduled flows for active tenants only', async () => {
  await scanScheduledFlows(now)
  const ran = await withSuperAdmin(db, (tx) =>
    tx
      .select({ tenantId: formAutomations.tenantId, at: formAutomations.lastScheduledRunAt })
      .from(formAutomations)
      .where(inArray(formAutomations.tenantId, tenantIds)),
  )
  expect(ran.filter((row) => row.at).map((row) => row.tenantId)).toEqual([ids.active])
})

it('refuses to run a report or brief as a member of an inactive tenant', async () => {
  const runAs = (tenantId: string) =>
    withSuperAdmin(db, (tx) =>
      resolveRunAsContext(tx, tenantId, { tenantUserId: tenantId, roleId: null }, 'Report'),
    )
  expect((await runAs(ids.active)).requestCtx.tenantId).toBe(ids.active)
  await expect(runAs(ids.suspended)).rejects.toThrow('tenant is no longer active')
  await expect(runAs(ids.archived)).rejects.toThrow('tenant is no longer active')
})
