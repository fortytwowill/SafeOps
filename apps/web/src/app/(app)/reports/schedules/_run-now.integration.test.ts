import { randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { createClient, withTenant } from '@beaconhs/db'
import {
  reportDefinitions,
  reportRuns,
  reportSchedules,
  tenants,
  tenantUsers,
  users,
} from '@beaconhs/db/schema'
import type { RequestContext } from '@beaconhs/tenant'

const mocks = vi.hoisted(() => ({ context: vi.fn(), enqueue: vi.fn(), limit: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/auth', () => ({ requireRequestContext: mocks.context }))
vi.mock('@beaconhs/jobs', () => ({ enqueueReportRun: mocks.enqueue }))
vi.mock('@beaconhs/jobs/rate-limit', () => ({ consumeRateLimit: mocks.limit }))
import { runScheduleNow } from './actions'

for (const url of [process.env.DATABASE_URL, process.env.SUPERADMIN_DATABASE_URL]) {
  if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname))
    throw new Error('Manual report run tests require an isolated localhost database')
}
const app = createClient({ url: process.env.DATABASE_URL, max: 3 })
const admin = createClient({ url: process.env.SUPERADMIN_DATABASE_URL })
const tenantId = randomUUID()
const userId = randomUUID()
const memberId = randomUUID()
const scheduleId = randomUUID()
const setRuns = (fields: Partial<typeof reportRuns.$inferInsert>) =>
  admin.db.update(reportRuns).set(fields).where(eq(reportRuns.tenantId, tenantId))
const runs = () => admin.db.select().from(reportRuns).where(eq(reportRuns.tenantId, tenantId))

beforeAll(async () => {
  await admin.db.insert(tenants).values({ id: tenantId, slug: tenantId, name: 'Manual runs' })
  await admin.db.insert(users).values({ id: userId, name: 'S', email: `${userId}@example.test` })
  await admin.db.insert(tenantUsers).values({ id: memberId, tenantId, userId, status: 'active' })
  const [definition] = await admin.db
    .insert(reportDefinitions)
    .values({
      tenantId,
      slug: 'r',
      name: 'R',
      category: 'incidents',
      query: { entity: 'incidents', columns: ['title'] },
      layout: {},
    } as unknown as typeof reportDefinitions.$inferInsert)
    .returning()
  await admin.db.insert(reportSchedules).values({
    id: scheduleId,
    tenantId,
    definitionId: definition!.id,
    name: 'Daily',
    cadence: 'daily',
    hour: 6,
    minute: 0,
    runAsTenantUserId: memberId,
  })
  mocks.context.mockResolvedValue({
    tenantId,
    userId,
    membership: { id: memberId },
    isSuperAdmin: false,
    permissions: new Set(['reports.schedule']),
    scopes: [],
    db: (run: Parameters<RequestContext['db']>[0]) => withTenant(app.db, tenantId, run),
  })
})
beforeEach(async () => {
  await admin.db.delete(reportRuns).where(eq(reportRuns.tenantId, tenantId))
  mocks.enqueue.mockClear()
  mocks.limit.mockResolvedValue({ allowed: true })
})
afterAll(async () => {
  await admin.db.delete(reportRuns).where(eq(reportRuns.tenantId, tenantId))
  await admin.db.delete(reportSchedules).where(eq(reportSchedules.tenantId, tenantId))
  await admin.db.delete(tenants).where(eq(tenants.id, tenantId))
  await admin.db.delete(users).where(eq(users.id, userId))
  await Promise.all([app.sql.end(), admin.sql.end()])
})

it('starts one run when the button is pressed several times at once', async () => {
  const results = await Promise.all([1, 2, 3].map(() => runScheduleNow(scheduleId)))
  expect(results.filter((r) => r?.error.includes('already running'))).toHaveLength(2)
  expect(await runs()).toHaveLength(1)
  expect(mocks.enqueue).toHaveBeenCalledTimes(1)
})

it('runs again once the last run finished, or was lost by the worker', async () => {
  await runScheduleNow(scheduleId)
  await setRuns({ status: 'succeeded' })
  expect(await runScheduleNow(scheduleId)).toBeUndefined()
  await setRuns({ startedAt: new Date(Date.now() - 2 * 3_600_000) })
  expect(await runScheduleNow(scheduleId)).toBeUndefined()
  expect(await runs()).toHaveLength(3)
})

it('limits manual runs across the workspace', async () => {
  mocks.limit.mockResolvedValue({ allowed: false })
  expect(await runScheduleNow(scheduleId)).toEqual({ error: expect.stringContaining('last hour') })
  expect(await runs()).toHaveLength(0)
})
