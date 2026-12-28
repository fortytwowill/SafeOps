import { randomUUID } from 'node:crypto'
import { afterAll, expect, it } from 'vitest'
import { createClient, type Database } from '@beaconhs/db'
import {
  roleAssignments,
  roles,
  tenantNotificationSettings,
  tenants,
  tenantUsers,
  users,
  type RoleScope,
} from '@beaconhs/db/schema'
import { resolveNotificationAudienceUserIds } from './recipients'

const url = process.env.SUPERADMIN_DATABASE_URL
if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname))
  throw new Error('Recipient tests require an isolated localhost database')
const admin = createClient({ url, max: 1 })
afterAll(() => admin.sql.end())

class Rollback extends Error {}

it('tells role holders only about records they may open', async () => {
  const site = randomUUID()
  const seen: Record<string, string[]> = {}
  await admin.db
    .transaction(async (transaction) => {
      const tx = transaction as unknown as Database
      const tenantId = randomUUID()
      await tx.insert(tenants).values({ id: tenantId, slug: tenantId, name: 'Audience' })
      const names = new Map<string, string>()
      const roleIds = new Map<string, string>()
      for (const [key, permissions] of [
        ['manager', ['incidents.read.all']],
        ['foreman', ['incidents.read.site']],
      ] as const) {
        const id = randomUUID()
        roleIds.set(key, id)
        await tx
          .insert(roles)
          .values({ id, tenantId, key, name: key, permissions: [...permissions] })
      }
      const member = async (name: string, role: string, scope: RoleScope, isSuperAdmin = false) => {
        const userId = randomUUID()
        const tenantUserId = randomUUID()
        names.set(userId, name)
        await tx
          .insert(users)
          .values({ id: userId, name, email: `${userId}@example.com`, isSuperAdmin })
        await tx
          .insert(tenantUsers)
          .values({ id: tenantUserId, tenantId, userId, displayName: name, status: 'active' })
        await tx
          .insert(roleAssignments)
          .values({ tenantId, tenantUserId, roleId: roleIds.get(role)!, scope })
        return userId
      }
      const here: RoleScope = { type: 'sites', siteIds: [site] }
      const elsewhere: RoleScope = { type: 'sites', siteIds: [randomUUID()] }
      await member('manager', 'manager', elsewhere)
      await member('here', 'foreman', here)
      await member('elsewhere', 'foreman', elsewhere)
      await member('platform', 'foreman', elsewhere, true)
      const chosen = await member('chosen', 'foreman', elsewhere)
      const reporter = await member('reporter', 'foreman', elsewhere)
      await tx.insert(tenantNotificationSettings).values({
        tenantId,
        category: 'incident',
        roleKeys: ['manager', 'foreman'],
        userIds: [chosen],
      })
      const read = async (record?: { prefix: string; siteId: string | null }) =>
        (await resolveNotificationAudienceUserIds(tx, tenantId, 'incident', [reporter], record))
          .map((id) => names.get(id)!)
          .sort()
      seen.site = await read({ prefix: 'incidents', siteId: site })
      seen.noSite = await read({ prefix: 'incidents', siteId: null })
      seen.noRecord = await read()
      throw new Rollback()
    })
    .catch((error) => {
      if (!(error instanceof Rollback)) throw error
    })
  expect(seen).toEqual({
    site: ['chosen', 'here', 'manager', 'platform', 'reporter'],
    noSite: ['chosen', 'manager', 'platform', 'reporter'],
    noRecord: ['chosen', 'elsewhere', 'here', 'manager', 'platform', 'reporter'],
  })
})
