import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RequestContext } from '@beaconhs/tenant'
import type * as AuditModule from '@/lib/audit'
const audit = vi.hoisted(() => ({ fail: false }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/audit', async (importActual) => {
  const actual = await importActual<typeof AuditModule>()
  return {
    ...actual,
    recordAuditInTransaction: async (
      ...args: Parameters<typeof actual.recordAuditInTransaction>
    ) => {
      if (audit.fail) throw new Error('audit write failed')
      return actual.recordAuditInTransaction(...args)
    },
  }
})
import { and, eq } from 'drizzle-orm'
import { createClient, withTenant } from '@beaconhs/db'
import {
  auditLog,
  domainEventOutbox,
  incidentContributingFactors,
  incidentEvents,
  incidentLostTimeEvents,
  incidentPeople,
  incidentPreventativeSteps,
  incidentRootCauseWhys,
  incidents,
  tenants,
  users,
} from '@beaconhs/db/schema'
import {
  changeIncidentStatus,
  deleteIncidentChild,
  insertIncidentChild,
  updateIncidentChild,
} from './_mutations'
import { canDeleteIncident } from '../_delete-access'

const url = process.env.DATABASE_URL,
  adminUrl = process.env.SUPERADMIN_DATABASE_URL
for (const value of [url, adminUrl]) {
  if (!value || !['localhost', '127.0.0.1'].includes(new URL(value).hostname))
    throw new Error('Incident mutation tests require an isolated localhost database')
}
const app = createClient({ url, max: 2 }),
  admin = createClient({ url: adminUrl, max: 2 })
const tenantId = randomUUID(),
  userId = randomUUID()
const ctx: RequestContext = {
  tenantId,
  userId,
  membership: null,
  personId: null,
  isSuperAdmin: false,
  permissions: new Set(),
  scopes: [],
  timezone: 'America/Toronto',
  locale: 'en',
  defaultLocale: 'en',
  enabledLocales: ['en'],
  localeOverride: null,
  regulatory: {} as RequestContext['regulatory'],
  db: (run) => withTenant(app.db, tenantId, run),
}
/** The incident the caller was authorized for, and another one in the same tenant. */
let authorized = '',
  foreign = ''

const children = [
  {
    name: 'people',
    table: incidentPeople,
    row: { personNameText: 'Original', role: 'witness' },
    change: { personNameText: 'Changed' },
  },
  {
    name: 'lost time',
    table: incidentLostTimeEvents,
    row: { status: 'off_work', validFrom: '2026-01-05' },
    change: { validFrom: '2026-02-01' },
  },
  {
    name: 'timeline events',
    table: incidentEvents,
    row: { occurredAt: new Date('2026-01-05T10:00:00Z'), description: 'Original' },
    change: { description: 'Changed' },
  },
  {
    name: 'contributing factors',
    table: incidentContributingFactors,
    row: { category: 'training', description: 'Original' },
    change: { description: 'Changed' },
  },
  {
    name: 'root-cause whys',
    table: incidentRootCauseWhys,
    row: { ordinal: 1, whyText: 'Original' },
    change: { whyText: 'Changed' },
  },
  {
    name: 'preventative steps',
    table: incidentPreventativeSteps,
    row: { description: 'Original' },
    change: { description: 'Changed' },
  },
] as const

type Child = (typeof children)[number]
// One shape for the table union: the six tables share id, tenantId and incidentId.
type AnyChild = typeof incidentPeople

async function addRow(child: Child, incidentId: string): Promise<string> {
  const [row] = await admin.db
    .insert(child.table as AnyChild)
    .values({ ...(child.row as object), tenantId, incidentId } as AnyChild['$inferInsert'])
    .returning()
  return row!.id
}
const readRow = async (child: Child, id: string) =>
  (
    await admin.db
      .select()
      .from(child.table as AnyChild)
      .where(eq((child.table as AnyChild).id, id))
  )[0]
const auditRows = (entityId: string) =>
  admin.db
    .select()
    .from(auditLog)
    .where(and(eq(auditLog.tenantId, tenantId), eq(auditLog.entityId, entityId)))
const update = (child: Child, id: string, incidentId: string) =>
  updateIncidentChild(
    ctx,
    child.table as AnyChild,
    { id, incidentId },
    child.change as Partial<AnyChild['$inferInsert']>,
    () => ({ summary: 'Edited' }),
  )
const remove = (child: Child, id: string, incidentId: string) =>
  deleteIncidentChild(ctx, child.table as AnyChild, { id, incidentId }, () => ({
    summary: 'Removed',
  }))

beforeAll(async () => {
  await admin.db.insert(tenants).values({ id: tenantId, slug: tenantId, name: 'Mutations' })
  await admin.db
    .insert(users)
    .values({ id: userId, name: 'Investigator', email: `${userId}@example.test` })
})
beforeEach(async () => {
  audit.fail = false
  authorized = randomUUID()
  foreign = randomUUID()
  await admin.db.insert(incidents).values(
    [authorized, foreign].map((id) => ({
      id,
      tenantId,
      reference: `INC-${id}`,
      title: 'Test',
      type: 'near_miss' as const,
      severity: 'no_injury' as const,
      occurredAt: new Date(),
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

describe.each(children)('incident $name', (child) => {
  it('does not update or delete a row that belongs to another incident', async () => {
    const id = await addRow(child, foreign)
    const before = await readRow(child, id)

    expect(await update(child, id, authorized)).toBe(false)
    expect(await remove(child, id, authorized)).toBe(false)

    expect(await readRow(child, id)).toEqual(before)
    expect(await auditRows(authorized)).toEqual([])
    expect(await auditRows(foreign)).toEqual([])
  })

  it('updates and deletes its own row with one audit entry each', async () => {
    const id = await addRow(child, authorized)

    expect(await update(child, id, authorized)).toBe(true)
    expect(await readRow(child, id)).toMatchObject(child.change)
    expect(await remove(child, id, authorized)).toBe(true)
    expect(await readRow(child, id)).toBeUndefined()

    expect((await auditRows(authorized)).map((row) => row.summary).sort()).toEqual([
      'Edited',
      'Removed',
    ])
  })

  it('keeps the row unchanged when the audit entry cannot be written', async () => {
    const id = await addRow(child, authorized)
    const before = await readRow(child, id)
    audit.fail = true

    await expect(update(child, id, authorized)).rejects.toThrow('audit write failed')
    await expect(remove(child, id, authorized)).rejects.toThrow('audit write failed')

    expect(await readRow(child, id)).toEqual(before)
  })
})

describe.each(children)('closed incident $name', (child) => {
  it('refuses to add, change or remove a row until the incident is reopened', async () => {
    const id = await addRow(child, authorized)
    const before = await readRow(child, id)
    const add = () =>
      insertIncidentChild(ctx, child.table as AnyChild, authorized, child.row as object, {
        action: 'update',
        summary: 'Added',
      })
    await changeIncidentStatus(ctx, authorized, 'closed')

    await expect(update(child, id, authorized)).rejects.toThrow('Incident is locked')
    await expect(remove(child, id, authorized)).rejects.toThrow('Incident is locked')
    await expect(add()).rejects.toThrow('Incident is locked')
    expect(await readRow(child, id)).toEqual(before)
    expect(await auditRows(authorized)).toHaveLength(1)

    await changeIncidentStatus(ctx, authorized, 'reported')
    expect(await remove(child, id, authorized)).toBe(true)
    await add()
    expect(await auditRows(authorized)).toHaveLength(4)
  })
})

describe('incident delete access', () => {
  const reporter = 'reporter-membership'
  const member = {
    ...ctx,
    membership: { id: reporter } as RequestContext['membership'],
    permissions: new Set(['incidents.delete.own']),
  }
  const manager = { ...ctx, isSuperAdmin: true }

  it('lets nobody delete a closed incident', () => {
    for (const caller of [member, manager]) {
      const own = { reportedByTenantUserId: reporter }
      expect(canDeleteIncident(caller, { ...own, locked: false })).toBe(true)
      expect(canDeleteIncident(caller, { ...own, locked: true })).toBe(false)
    }
  })
})

describe('incident status change', () => {
  const incident = async () =>
    (await admin.db.select().from(incidents).where(eq(incidents.id, authorized)))[0]!
  const events = () =>
    admin.db.select().from(domainEventOutbox).where(eq(domainEventOutbox.subjectId, authorized))

  it('closes the incident with its event and audit entry, once', async () => {
    expect(await changeIncidentStatus(ctx, authorized, 'closed')).toBe(true)
    expect(await changeIncidentStatus(ctx, authorized, 'closed')).toBe(false)

    expect(await incident()).toMatchObject({ status: 'closed', locked: true, inProgress: false })
    expect(await events()).toHaveLength(1)
    expect((await auditRows(authorized)).map((row) => row.summary)).toEqual([
      'Status changed to "closed"',
    ])
  })

  it('leaves the incident open when the audit entry cannot be written', async () => {
    const before = await incident()
    audit.fail = true

    await expect(changeIncidentStatus(ctx, authorized, 'closed')).rejects.toThrow(
      'audit write failed',
    )

    expect(await incident()).toEqual(before)
    expect(await events()).toEqual([])
  })
})
