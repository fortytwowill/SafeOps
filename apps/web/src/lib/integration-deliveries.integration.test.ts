import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
vi.mock('server-only', () => ({}))
import { eq } from 'drizzle-orm'
import { createClient, withTenant } from '@beaconhs/db'
import {
  domainEventOutbox,
  integrationExportLog,
  tenantIntegrations,
  tenants,
} from '@beaconhs/db/schema'
import type { RequestContext } from '@beaconhs/tenant'
import { deliveriesForSubject } from './integration-deliveries'

const url = process.env.DATABASE_URL,
  adminUrl = process.env.SUPERADMIN_DATABASE_URL
for (const value of [url, adminUrl]) {
  if (!value || !['localhost', '127.0.0.1'].includes(new URL(value).hostname))
    throw new Error('Delivery history tests require an isolated localhost database')
}
const app = createClient({ url, max: 1 }),
  admin = createClient({ url: adminUrl, max: 1 })
const tenantId = randomUUID()
const trigger = 'training_class.completed'
const failed = randomUUID(),
  waiting = randomUUID()
const ctx = {
  tenantId,
  db: (run: Parameters<RequestContext['db']>[0]) => withTenant(app.db, tenantId, run),
} as unknown as RequestContext

beforeAll(async () => {
  await admin.db.insert(tenants).values({ id: tenantId, slug: tenantId, name: 'Deliveries' })
  const [automation] = await admin.db
    .insert(tenantIntegrations)
    .values({
      tenantId,
      name: 'Payroll',
      triggerKey: trigger,
      destinationKey: 'http',
      enabled: true,
      lastError: 'Rejected: Sam Payne, SIN 123',
    })
    .returning()
  for (const subjectId of [failed, waiting])
    await admin.db.insert(domainEventOutbox).values({
      tenantId,
      eventType: trigger,
      subjectId,
      dedupKey: subjectId,
      payload: { integration: {} } as never,
      integrationPublishedAt: new Date(),
    })
  await admin.db.insert(integrationExportLog).values({
    tenantId,
    automationId: automation!.id,
    subjectType: trigger,
    subjectId: failed,
    externalSystem: 'http',
    status: 'failed',
    detail: { error: 'Rejected: Sam Payne, SIN 123' },
  })
})
afterAll(async () => {
  await admin.db.delete(tenants).where(eq(tenants.id, tenantId))
  await app.sql.end()
  await admin.sql.end()
})

it('shows on a record only the delivery error of that record', async () => {
  expect(await deliveriesForSubject(ctx, trigger, failed)).toMatchObject([
    { status: 'failed', error: 'Rejected: Sam Payne, SIN 123' },
  ])
  expect(await deliveriesForSubject(ctx, trigger, waiting)).toMatchObject([
    { status: 'not_delivered', error: null },
  ])
})
