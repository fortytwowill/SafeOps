import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import type { Database } from '@beaconhs/db'

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0]
const state = vi.hoisted(() => ({
  pools: [] as Array<{ end: () => Promise<void> }>,
  jobs: [] as { queue: string; data: Record<string, unknown> }[],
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
    async add(_name: string, data: Record<string, unknown>) {
      state.jobs.push({ queue: this.queue, data })
    }
  },
}))

import { eq, inArray } from 'drizzle-orm'
import { db, withSuperAdmin } from '@beaconhs/db'
import {
  notificationPreferences,
  notifications,
  tenantNotificationPolicy,
  tenantNotificationSettings,
  tenants,
  tenantUsers,
  users,
} from '@beaconhs/db/schema'
import { scanDigests } from './digest-scanner'

const tenantId = randomUUID(),
  userId = randomUUID(),
  criticalOnlyUserId = randomUUID()
const now = new Date('2026-12-02T14:00:00Z')

beforeAll(async () => {
  await withSuperAdmin(db, async (tx) => {
    await tx.insert(tenants).values({ id: tenantId, slug: tenantId, name: 'Digest' })
    await tx.insert(users).values([
      { id: userId, name: 'U', email: `${userId}@example.com` },
      {
        id: criticalOnlyUserId,
        name: 'Critical-only',
        email: `${criticalOnlyUserId}@example.com`,
      },
    ])
    await tx.insert(tenantUsers).values([
      { tenantId, userId },
      { tenantId, userId: criticalOnlyUserId },
    ])
    await tx
      .insert(tenantNotificationPolicy)
      .values({ tenantId, digestMode: 'daily', digestHourUtc: 14 })
    await tx.insert(tenantNotificationSettings).values([
      { tenantId, category: 'incident', enabled: true, channels: ['in_app'] },
      { tenantId, category: 'journal', enabled: true, channels: ['in_app', 'email'] },
    ])
    await tx
      .insert(notificationPreferences)
      .values({ tenantId, userId, category: 'document', channel: 'email', enabled: false })
    await tx.insert(notifications).values([
      ...['incident', 'journal', 'document', 'training'].map((category) => ({
        tenantId,
        userId,
        category,
        type: 'test',
        title: `About ${category}`,
        occurredAt: new Date(now.getTime() - 60_000),
      })),
      {
        tenantId,
        userId,
        category: 'journal',
        type: 'test',
        title: 'Critical journal alert',
        isCritical: true,
        occurredAt: new Date(now.getTime() - 30_000),
      },
      {
        tenantId,
        userId: criticalOnlyUserId,
        category: 'journal',
        type: 'test',
        title: 'Critical-only alert',
        isCritical: true,
        occurredAt: new Date(now.getTime() - 30_000),
      },
    ])
  })
})
afterAll(async () => {
  await withSuperAdmin(db, async (tx) => {
    await tx.delete(tenants).where(eq(tenants.id, tenantId))
    await tx.delete(users).where(inArray(users.id, [userId, criticalOnlyUserId]))
  })
  await Promise.all(state.pools.map((pool) => pool.end()))
})

it('leaves out categories that a member or the tenant keeps out of email', async () => {
  await scanDigests(now)
  const mails = state.jobs.filter((job) =>
    JSON.stringify(job.data).includes(`${userId}@example.com`),
  )
  expect(mails).toHaveLength(1)
  const { text } = mails[0]!.data as { text: string }
  expect(text).toContain('About journal')
  expect(text).toContain('About training')
  expect(text).not.toContain('About incident')
  expect(text).not.toContain('About document')
  expect(text).not.toContain('Critical journal alert')
  expect(
    mails.some((job) => JSON.stringify(job.data).includes(`${criticalOnlyUserId}@example.com`)),
  ).toBe(false)
})
