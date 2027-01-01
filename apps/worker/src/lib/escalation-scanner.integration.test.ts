import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import type { Database } from '@beaconhs/db'

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0]
const state = vi.hoisted(() => ({
  pools: [] as Array<{ end: () => Promise<void> }>,
  jobs: [] as { queue: string; data: { tenantId?: string }; opts?: { jobId?: string } }[],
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
    async add(_name: string, data: { tenantId?: string }, opts?: { jobId?: string }) {
      state.jobs.push({ queue: this.queue, data, opts })
    }
  },
}))

import { and, eq } from 'drizzle-orm'
import { db, withSuperAdmin } from '@beaconhs/db'
import {
  complianceObligations,
  complianceStatus,
  notifications,
  roleAssignments,
  roles,
  tenantNotificationSettings,
  tenants,
  tenantUsers,
  users,
} from '@beaconhs/db/schema'
import { scanEscalations } from './escalation-scanner'

const tenantId = randomUUID()
const userId = randomUUID()
let obligationId: string

beforeAll(async () => {
  await withSuperAdmin(db, async (tx) => {
    await tx.insert(tenants).values({ id: tenantId, slug: tenantId, name: 'Ladder' })
    await tx.insert(users).values({ id: userId, name: 'U', email: `${userId}@example.com` })
    const [member] = await tx.insert(tenantUsers).values({ tenantId, userId }).returning()
    const [role] = await tx
      .insert(roles)
      .values({ tenantId, key: 'manager', name: 'Manager', permissions: [] })
      .returning()
    await tx.insert(roleAssignments).values({
      tenantId,
      tenantUserId: member!.id,
      roleId: role!.id,
      scope: { type: 'tenant' },
    })
    await tx.insert(tenantNotificationSettings).values({
      tenantId,
      category: 'compliance',
      // A ladder saved before the limit existed.
      escalation: Array.from({ length: 50 }, () => ({ afterDays: 1, roleKeys: ['manager'] })),
    })
    const [obligation] = await tx
      .insert(complianceObligations)
      .values({
        tenantId,
        title: 'Toolbox talk',
        sourceModule: 'journal',
        subjectKind: 'per_person',
        recurrenceKind: 'frequency',
        targetRef: {},
        recurrence: { kind: 'frequency', frequency: 'week', quantity: 1 },
      })
      .returning()
    obligationId = obligation!.id
    await tx.insert(complianceStatus).values({
      tenantId,
      obligationId,
      subjectKey: 'person',
      status: 'overdue',
      dueOn: '2026-01-01',
    })
  })
})
afterAll(async () => {
  await withSuperAdmin(db, async (tx) => {
    await tx.delete(tenants).where(eq(tenants.id, tenantId))
    await tx.delete(users).where(eq(users.id, userId))
  })
  await Promise.all(state.pools.map((pool) => pool.end()))
})

it('suppresses a pre-dueOn escalation created after its due date, and releases it in the next cycle', async () => {
  state.jobs.length = 0
  const [legacy] = await withSuperAdmin(db, async (tx) =>
    tx
      .insert(notifications)
      .values({
        tenantId,
        userId,
        category: 'compliance',
        type: 'compliance.escalation',
        title: 'Escalation',
        data: { obligationId, subjectKey: 'person', step: 0 },
        occurredAt: new Date('2026-01-02T00:00:00Z'),
      })
      .returning({ id: notifications.id }),
  )
  await scanEscalations()
  expect(state.jobs.filter((job) => job.data.tenantId === tenantId)).toHaveLength(9)

  await withSuperAdmin(db, async (tx) => {
    await tx
      .update(complianceStatus)
      .set({ dueOn: '2026-02-01' })
      .where(
        and(
          eq(complianceStatus.tenantId, tenantId),
          eq(complianceStatus.obligationId, obligationId),
        ),
      )
  })
  state.jobs.length = 0
  await scanEscalations()
  expect(state.jobs.filter((job) => job.data.tenantId === tenantId)).toHaveLength(10)
  await withSuperAdmin(db, async (tx) => {
    await tx.delete(notifications).where(eq(notifications.id, legacy!.id))
    await tx
      .update(complianceStatus)
      .set({ dueOn: '2026-01-01' })
      .where(
        and(
          eq(complianceStatus.tenantId, tenantId),
          eq(complianceStatus.obligationId, obligationId),
        ),
      )
  })
  state.jobs.length = 0
})

it('follows at most ten steps of a stored ladder', async () => {
  await scanEscalations()
  expect(state.jobs.filter((job) => job.data.tenantId === tenantId)).toHaveLength(10)
})

it('escalates the same subject again in a later overdue cycle', async () => {
  state.jobs.length = 0
  await scanEscalations()
  const first = state.jobs.filter((job) => job.data.tenantId === tenantId)
  expect(first).toHaveLength(10)

  await withSuperAdmin(db, async (tx) => {
    await tx.insert(notifications).values({
      tenantId,
      userId,
      category: 'compliance',
      type: 'compliance.escalation',
      title: 'Escalation',
      data: { obligationId, subjectKey: 'person', dueOn: '2026-01-01', step: 0 },
    })
  })
  state.jobs.length = 0
  await scanEscalations()
  const sameCycle = state.jobs.filter((job) => job.data.tenantId === tenantId)
  expect(sameCycle).toHaveLength(9)

  await withSuperAdmin(db, async (tx) => {
    await tx
      .update(complianceStatus)
      .set({ dueOn: '2026-02-01' })
      .where(
        and(
          eq(complianceStatus.tenantId, tenantId),
          eq(complianceStatus.obligationId, obligationId),
        ),
      )
  })
  state.jobs.length = 0
  await scanEscalations()
  const nextCycle = state.jobs.filter((job) => job.data.tenantId === tenantId)
  expect(nextCycle).toHaveLength(10)
  expect(nextCycle[0]!.opts?.jobId).not.toBe(first[0]!.opts?.jobId)
})
