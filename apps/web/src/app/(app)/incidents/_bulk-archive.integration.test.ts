import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import type { RequestContext } from '@beaconhs/tenant'
const auth = vi.hoisted(() => ({ context: null as RequestContext | null }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/auth', () => ({ requireRequestContext: async () => auth.context }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
import { eq, sql } from 'drizzle-orm'
import { createClient, withTenant } from '@beaconhs/db'
import {
  incidentClassifications,
  incidents,
  tenants,
  tenantUsers,
  users,
} from '@beaconhs/db/schema'
import { bulkArchiveIncidents, bulkSetIncidentClassification } from './_actions'

const url = process.env.DATABASE_URL,
  adminUrl = process.env.SUPERADMIN_DATABASE_URL
for (const value of [url, adminUrl]) {
  if (!value || !['localhost', '127.0.0.1'].includes(new URL(value).hostname))
    throw new Error('Incident archive tests require an isolated localhost database')
}
const app = createClient({ url, max: 2 }),
  admin = createClient({ url: adminUrl, max: 2 })
const tenantId = randomUUID(),
  userId = randomUUID(),
  memberId = randomUUID()
let own = '',
  other = ''

function signIn(permissions: string[]) {
  auth.context = {
    tenantId,
    userId,
    membership: { id: memberId, displayName: 'Reporter' },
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
}
const deletedAt = async (id: string) =>
  (await admin.db.select().from(incidents).where(eq(incidents.id, id)))[0]!.deletedAt

beforeAll(async () => {
  await admin.db.insert(tenants).values({ id: tenantId, slug: tenantId, name: 'Archive' })
  await admin.db
    .insert(users)
    .values({ id: userId, name: 'Reporter', email: `${userId}@example.test` })
  await admin.db.insert(tenantUsers).values({ id: memberId, tenantId, userId })
})
beforeEach(async () => {
  own = randomUUID()
  other = randomUUID()
  await admin.db.insert(incidents).values(
    [own, other].map((id) => ({
      id,
      tenantId,
      reference: `INC-${id}`,
      title: 'Test',
      type: 'near_miss' as const,
      severity: 'no_injury' as const,
      occurredAt: new Date(),
      reportedByTenantUserId: id === own ? memberId : null,
    })),
  )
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

it('refuses to archive with only the edit right', async () => {
  signIn(['incidents.read.all', 'incidents.update'])
  expect(await bulkArchiveIncidents({ incidentIds: [own, other] })).toEqual({
    ok: false,
    error: 'You do not have permission to delete incidents.',
  })
  expect(await deletedAt(own)).toBeNull()
  expect(await deletedAt(other)).toBeNull()
})

it('archives only the reports the caller may delete', async () => {
  signIn(['incidents.read.all', 'incidents.update', 'incidents.delete.own'])
  expect(await bulkArchiveIncidents({ incidentIds: [own, other] })).toEqual({
    ok: true,
    updated: 1,
    skipped: 1,
  })
  expect(await deletedAt(own)).toBeInstanceOf(Date)
  expect(await deletedAt(other)).toBeNull()
})

it('lets an incident manager archive every selected report', async () => {
  signIn(['incidents.read.all', 'incidents.manage'])
  expect(await bulkArchiveIncidents({ incidentIds: [own, other] })).toEqual({
    ok: true,
    updated: 2,
    skipped: 0,
  })
  expect(await deletedAt(other)).toBeInstanceOf(Date)
})

it('leaves out a report closed or deleted while the bulk action waits for it', async () => {
  signIn(['incidents.read.all', 'incidents.update', 'incidents.manage'])
  const classificationId = randomUUID()
  await admin.db
    .insert(incidentClassifications)
    .values({ id: classificationId, tenantId, name: 'Minor' })
  /** Runs the bulk action while another session holds the row with an uncommitted change. */
  const during = async <T>(
    change: Partial<typeof incidents.$inferInsert>,
    bulk: () => Promise<T>,
  ) => {
    let result!: Promise<T>
    await admin.db.transaction(async (tx) => {
      await tx.update(incidents).set(change).where(eq(incidents.id, own))
      result = bulk()
      await vi.waitFor(async () => {
        const waiting = await tx.execute(
          sql`select 1 from pg_locks where not granted and pid <> pg_backend_pid()`,
        )
        expect(waiting).toHaveLength(1)
      })
    })
    return result
  }
  expect(
    await during({ locked: true }, () =>
      bulkSetIncidentClassification({ incidentIds: [own], classificationId }),
    ),
  ).toEqual({ ok: true, updated: 0, skipped: 1 })
  expect(
    await during({ deletedAt: new Date() }, () => bulkArchiveIncidents({ incidentIds: [own] })),
  ).toEqual({ ok: true, updated: 0, skipped: 1 })
})
