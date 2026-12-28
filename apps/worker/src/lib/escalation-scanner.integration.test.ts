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

import { eq } from 'drizzle-orm'
import { db, withSuperAdmin } from '@beaconhs/db'
import {
  complianceObligations,
  complianceStatus,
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
    await tx.insert(complianceStatus).values({
      tenantId,
      obligationId: obligation!.id,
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

it('follows at most ten steps of a stored ladder', async () => {
  await scanEscalations()
  expect(state.jobs.filter((job) => job.data.tenantId === tenantId)).toHaveLength(10)
})
