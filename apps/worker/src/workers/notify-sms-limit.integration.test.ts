import { randomUUID } from 'node:crypto'
import type { Job } from 'bullmq'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import type { Database } from '@beaconhs/db'
import type { NotifyJobData } from '@beaconhs/jobs'

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0]
const state = vi.hoisted(() => ({
  pools: [] as Array<{ end: () => Promise<void> }>,
  texted: [] as string[],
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
vi.mock('../lib/resolve-sms-transport', () => ({
  resolveSmsDelivery: async () => ({ kind: 'transport', transport: { provider: 'twilio' } }),
}))
vi.mock('@beaconhs/sms', () => ({
  sendSmsVia: async (_transport: unknown, message: { to: string }) => {
    state.texted.push(message.to)
    return { id: 'sms' }
  },
}))

import { eq } from 'drizzle-orm'
import { db, withSuperAdmin } from '@beaconhs/db'
import { people, smsLog, tenants, tenantUsers, users } from '@beaconhs/db/schema'
import { processNotification } from './notify'

const tenantId = randomUUID(),
  userId = randomUUID()

beforeAll(async () => {
  await withSuperAdmin(db, async (tx) => {
    await tx.insert(tenants).values({ id: tenantId, slug: tenantId, name: 'Texts' })
    await tx.insert(users).values({ id: userId, name: 'U', email: `${userId}@example.test` })
    await tx.insert(tenantUsers).values({ tenantId, userId })
    await tx
      .insert(people)
      .values({ tenantId, userId, firstName: 'A', lastName: 'B', phone: '+15555550123' })
  })
})
afterAll(async () => {
  await withSuperAdmin(db, async (tx) => {
    await tx.delete(smsLog).where(eq(smsLog.tenantId, tenantId))
    await tx.delete(tenants).where(eq(tenants.id, tenantId))
    await tx.delete(users).where(eq(users.id, userId))
  })
  await Promise.all(state.pools.map((pool) => pool.end()))
})

const text = (over: object = {}) =>
  processNotification({
    id: randomUUID(),
    data: {
      tenantId,
      userIds: [userId],
      category: 'training',
      type: 'training.request',
      title: 'Sign',
      linkPath: `/records/${tenantId}`,
      channels: ['sms'],
      delivery: 'immediate',
      ...over,
    },
  } as Job<NotifyJobData>)

it('stops texting a person about one record after five texts in a day', async () => {
  for (let i = 0; i < 7; i++) await text()
  expect(state.texted).toHaveLength(5)
  await text({ linkPath: `/records/${userId}` })
  expect(state.texted).toHaveLength(6)
  await text({ isCritical: true })
  expect(state.texted).toHaveLength(7)
})
