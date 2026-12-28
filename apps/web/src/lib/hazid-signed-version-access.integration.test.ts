import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import type { RequestContext } from '@beaconhs/tenant'

let current: RequestContext
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/auth', () => ({ requireRequestContext: async () => current }))

import { eq } from 'drizzle-orm'
import { createClient, withTenant } from '@beaconhs/db'
import {
  formTemplates,
  hazidAssessments,
  hazidSigningRounds,
  roleAssignments,
  roles,
  tenants,
  tenantUsers,
  type HazidSigningSnapshot,
  users,
} from '@beaconhs/db/schema'
import { loadSignedVersion } from './hazid-signing-history'

const url = process.env.DATABASE_URL
const adminUrl = process.env.SUPERADMIN_DATABASE_URL
for (const value of [url, adminUrl]) {
  if (!value || !['localhost', '127.0.0.1', '::1', '[::1]'].includes(new URL(value).hostname))
    throw new Error('This test requires an isolated localhost database')
}
const app = createClient({ url, max: 2 })
const admin = createClient({ url: adminUrl, max: 2 })
const tenantId = randomUUID()
const userId = randomUUID()
const membershipId = randomUUID()

function as(...permissions: string[]): RequestContext {
  current = {
    tenantId,
    userId,
    membership: { id: membershipId, displayName: 'Member' },
    personId: null,
    isSuperAdmin: false,
    permissions: new Set(permissions),
    scopes: [],
    timezone: 'America/Toronto',
    locale: 'en',
    defaultLocale: 'en',
    enabledLocales: ['en'],
    localeOverride: null,
    db: (run) => withTenant(app.db, tenantId, run),
  }
  return current
}

beforeAll(async () => {
  await admin.db.insert(tenants).values({ id: tenantId, slug: tenantId, name: 'Test' })
  await admin.db.insert(users).values({ id: userId, name: 'U', email: `${userId}@example.com` })
  await admin.db.insert(tenantUsers).values({ id: membershipId, tenantId, userId })
})
afterAll(async () => {
  try {
    await admin.db.delete(tenants).where(eq(tenants.id, tenantId))
    await admin.db.delete(users).where(eq(users.id, userId))
  } finally {
    await app.sql.end()
    await admin.sql.end()
  }
})

it('leaves plans limited to other roles out of a signed version', async () => {
  const db = admin.db
  const [open, limited] = await db
    .insert(formTemplates)
    .values(
      [null, ['medical']].map((allowedRoles) => ({
        tenantId,
        key: randomUUID(),
        name: 'Plan',
        // Archived after signing: still part of what the crew signed.
        status: 'archived' as const,
        allowedRoles,
      })),
    )
    .returning()
  const [assessment] = await db
    .insert(hazidAssessments)
    .values({
      tenantId,
      reference: 'HA-1',
      occurredAt: new Date(),
      reportedByTenantUserId: membershipId,
    })
    .returning()
  const plan = (templateId: string): HazidSigningSnapshot['apps'][number] => ({
    templateId,
    name: 'Plan',
    version: 1,
    schema: { schemaVersion: 1, title: { en: 'Plan' }, sections: [], workflow: { steps: [] } },
    values: { answer: templateId },
    entities: {},
    people: [],
  })
  await db.insert(hazidSigningRounds).values({
    tenantId,
    assessmentId: assessment!.id,
    revision: 1,
    snapshot: { values: {}, apps: [plan(open!.id), plan(limited!.id)] },
  })
  const load = async (...permissions: string[]) => {
    const data = await loadSignedVersion(as(...permissions), assessment!.id, 1)
    return [data!.snapshot.apps.map((app) => app.templateId), data!.hiddenApps]
  }

  expect(await load('hazid.read.self')).toEqual([[open!.id], 1])

  const [role] = await db
    .insert(roles)
    .values({ tenantId, key: 'medical', name: 'Medical', permissions: ['hazid.read.self'] })
    .returning()
  await db
    .insert(roleAssignments)
    .values({ tenantId, tenantUserId: membershipId, roleId: role!.id, scope: { type: 'self' } })
  expect(await load('hazid.read.self')).toEqual([[open!.id, limited!.id], 0])
})
