import { randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { createClient, hashKioskPin } from '@beaconhs/db'
import { auditLog, kioskScans, people, tenants } from '@beaconhs/db/schema'

vi.mock('server-only', () => ({}))
vi.mock('next/headers', () => ({
  headers: async () => new Headers({ 'x-forwarded-for': '203.0.113.7' }),
}))
import { recordKioskScan } from './actions'

for (const url of [
  process.env.DATABASE_URL,
  process.env.SUPERADMIN_DATABASE_URL,
  process.env.REDIS_URL,
]) {
  if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname))
    throw new Error('Kiosk scan limit tests require isolated localhost services')
}
const admin = createClient({ url: process.env.SUPERADMIN_DATABASE_URL })
const tenantId = randomUUID()
const [ana, ben] = [randomUUID(), randomUUID()] as [string, string]

const scan = (personId: string, kind: 'in' | 'out' = 'in') =>
  recordKioskScan({
    tenantId,
    personId,
    kind,
    siteOrgUnitId: null,
    crewId: null,
    deviceLabel: null,
    pin: '482915',
  })

beforeAll(async () => {
  await admin.db.insert(tenants).values({
    id: tenantId,
    slug: tenantId,
    name: 'Kiosk',
    kioskPin: await hashKioskPin('482915'),
  })
  await admin.db.insert(people).values([
    { id: ana, tenantId, firstName: 'Ana', lastName: 'D' },
    { id: ben, tenantId, firstName: 'Ben', lastName: 'E' },
  ])
})
afterAll(async () => {
  await admin.db.delete(auditLog).where(eq(auditLog.tenantId, tenantId))
  await admin.db.delete(tenants).where(eq(tenants.id, tenantId))
  await admin.sql.end()
})

it('stops a flood of scans for one person and still serves the others', async () => {
  for (let i = 0; i < 20; i++)
    expect(await scan(ana, i % 2 ? 'out' : 'in')).toMatchObject({ ok: true })
  for (let i = 0; i < 3; i++)
    expect(await scan(ana)).toEqual({ ok: false, error: expect.stringContaining('many times') })
  expect(await scan(ben)).toMatchObject({ ok: true })
  const rows = await admin.db.select().from(kioskScans).where(eq(kioskScans.tenantId, tenantId))
  expect(rows).toHaveLength(21)
})
