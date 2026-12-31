import { randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { afterAll, expect, it } from 'vitest'
import { createClient, withTenant } from '@beaconhs/db'
import { equipmentCheckouts, equipmentItems, people, tenants } from '@beaconhs/db/schema'
import { lockEquipmentCustodyRows } from './equipment-custody'

const url = process.env.DATABASE_URL,
  adminUrl = process.env.SUPERADMIN_DATABASE_URL
for (const value of [url, adminUrl]) {
  if (!value || !['localhost', '127.0.0.1'].includes(new URL(value).hostname))
    throw new Error('Custody tests require an isolated localhost database')
}
const app = createClient({ url, max: 1 }),
  admin = createClient({ url: adminUrl, max: 1 })
const tenantId = randomUUID()

afterAll(async () => {
  try {
    await admin.db.delete(tenants).where(eq(tenants.id, tenantId))
  } finally {
    await app.sql.end()
    await admin.sql.end()
  }
})

it('sees an open checkout when it reads equipment alone', async () => {
  const personId = randomUUID(),
    itemId = randomUUID()
  await admin.db.insert(tenants).values({ id: tenantId, slug: tenantId, name: 'Custody' })
  await admin.db.insert(people).values({ id: personId, tenantId, firstName: 'A', lastName: 'B' })
  await admin.db
    .insert(equipmentItems)
    .values({ id: itemId, tenantId, assetTag: 'C1', name: 'Lift', qrToken: randomUUID() })
  await admin.db
    .insert(equipmentCheckouts)
    .values({ tenantId, equipmentItemId: itemId, holderPersonId: personId })
  const [item] = await withTenant(app.db, tenantId, (tx) => lockEquipmentCustodyRows(tx, [itemId]))
  expect(item!.isCheckedOut).toBe(true)
})
