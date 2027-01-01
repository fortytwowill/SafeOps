import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import type { RequestContext } from '@beaconhs/tenant'

let current: RequestContext
vi.mock('server-only', () => ({}))
vi.mock('@/lib/auth', () => ({ requireRequestContext: async () => current }))
import { eq } from 'drizzle-orm'
import { createClient, withTenant } from '@beaconhs/db'
import { people, personGroupMemberships, personGroups, tenants } from '@beaconhs/db/schema'
import { listPersonGroups, resolvePersonGroupEmails } from './person-group-emails-action'

const url = process.env.DATABASE_URL,
  adminUrl = process.env.SUPERADMIN_DATABASE_URL
for (const value of [url, adminUrl]) {
  if (!value || !['localhost', '127.0.0.1'].includes(new URL(value).hostname))
    throw new Error('People group tests require an isolated localhost database')
}
const app = createClient({ url, max: 1 }),
  admin = createClient({ url: adminUrl, max: 1 })
const tenantId = randomUUID(),
  groupId = randomUUID(),
  personId = randomUUID()
function as(...permissions: string[]) {
  current = {
    tenantId,
    userId: randomUUID(),
    membership: { id: randomUUID(), displayName: 'Member' },
    isSuperAdmin: false,
    permissions: new Set(permissions),
    scopes: [],
    db: (run: Parameters<RequestContext['db']>[0]) => withTenant(app.db, tenantId, run),
  } as unknown as RequestContext
}

beforeAll(async () => {
  await admin.db.insert(tenants).values({ id: tenantId, slug: tenantId, name: 'Groups' })
  await admin.db.insert(personGroups).values({ id: groupId, tenantId, name: 'First aid' })
  await admin.db.insert(people).values({
    id: personId,
    tenantId,
    firstName: 'A',
    lastName: 'B',
    email: 'a.b@example.test',
  })
  await admin.db.insert(personGroupMemberships).values({ tenantId, groupId, personId })
})
afterAll(async () => {
  await admin.db.delete(tenants).where(eq(tenants.id, tenantId))
  await app.sql.end()
  await admin.sql.end()
})

it('gives the addresses of a People group only to someone who can email a record', async () => {
  as('documents.read', 'forms.response.create')
  expect(await listPersonGroups()).toEqual([])
  await expect(resolvePersonGroupEmails(groupId)).rejects.toThrow('Person group not found')
  for (const permission of [
    'documents.manage',
    'inspections.update',
    'equipment.read.all',
    'hazid.update.own',
  ]) {
    as(permission)
    expect(await listPersonGroups()).toEqual([{ value: groupId, label: 'First aid' }])
    expect(await resolvePersonGroupEmails(groupId)).toEqual(['a.b@example.test'])
  }
  await expect(resolvePersonGroupEmails('not-a-group')).rejects.toThrow('Person group not found')
  await expect(resolvePersonGroupEmails(randomUUID())).rejects.toThrow('Person group not found')
})
