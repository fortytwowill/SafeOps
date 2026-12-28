import { randomUUID } from 'node:crypto'
import { afterAll, expect, it } from 'vitest'
import { createClient, type Database } from '@beaconhs/db'
import {
  people,
  personGroupMemberships,
  personGroups,
  tenants,
  tenantUsers,
  users,
} from '@beaconhs/db/schema'
import { resolveBriefRecipients } from './recipients'

const url = process.env.SUPERADMIN_DATABASE_URL
if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname))
  throw new Error('Brief recipient tests require an isolated localhost database')
const admin = createClient({ url, max: 1 })
afterAll(() => admin.sql.end())

class Rollback extends Error {}

it('sends to a People group without its suspended or removed members', async () => {
  let emails: string[] = []
  await admin.db
    .transaction(async (tx) => {
      const tenantId = randomUUID()
      const groupId = randomUUID()
      await tx.insert(tenants).values({ id: tenantId, slug: tenantId, name: 'Brief recipients' })
      await tx.insert(personGroups).values({ id: groupId, tenantId, name: 'Crew' })
      for (const status of [
        'active',
        'invited',
        'suspended',
        'no-membership',
        'no-account',
      ] as const) {
        const userId = status === 'no-account' ? null : `${status}-${tenantId}`
        if (userId) {
          await tx
            .insert(users)
            .values({ id: userId, email: `${userId}@example.test`, name: status })
          if (status !== 'no-membership')
            await tx.insert(tenantUsers).values({ tenantId, userId, status: status as 'active' })
        }
        const personId = randomUUID()
        await tx.insert(people).values({
          id: personId,
          tenantId,
          userId,
          firstName: status,
          lastName: 'Person',
          email: `${status}@example.test`,
        })
        await tx.insert(personGroupMemberships).values({ tenantId, groupId, personId })
      }
      const recipients = await resolveBriefRecipients(tx as unknown as Database, tenantId, {
        userIds: [],
        groupIds: [groupId],
        emails: [],
      })
      emails = recipients.map((recipient) => recipient.email)
      throw new Rollback()
    })
    .catch((error) => {
      if (!(error instanceof Rollback)) throw error
    })
  expect(emails.sort()).toEqual([
    'active@example.test',
    'invited@example.test',
    'no-account@example.test',
  ])
})
