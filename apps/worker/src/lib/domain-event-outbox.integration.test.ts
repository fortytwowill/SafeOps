import { randomUUID } from 'node:crypto'
import { and, eq, inArray } from 'drizzle-orm'
import { afterAll, expect, it, vi } from 'vitest'
import type { Database } from '@beaconhs/db'

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0]

const state = vi.hoisted(() => ({
  pools: [] as Array<{ end: () => Promise<void> }>,
  failing: new Set<string>(),
}))

vi.mock('@beaconhs/db', async (load) => {
  const actual = (await load()) as typeof import('@beaconhs/db')
  for (const value of [process.env.DATABASE_URL, process.env.SUPERADMIN_DATABASE_URL])
    if (!value || !['localhost', '127.0.0.1', '::1', '[::1]'].includes(new URL(value).hostname))
      throw new Error('Domain event outbox tests require an isolated localhost database')
  const app = actual.createClient({ url: process.env.DATABASE_URL!, max: 2 })
  const admin = actual.createClient({ url: process.env.SUPERADMIN_DATABASE_URL!, max: 5 })
  state.pools.push(app.sql, admin.sql)
  return {
    ...actual,
    db: app.db,
    withSuperAdmin: async <T>(_db: Database, run: (tx: Transaction) => Promise<T>) =>
      admin.db.transaction((tx) => run(tx)),
  }
})
// Stands in for the web app, whose flow webhook keeps failing for some events.
vi.mock('./domain-event-web-command', () => ({
  dispatchDomainEventWebCommand: async (id: string) => {
    if (state.failing.has(id)) throw new Error('Webhook returned 500')
  },
}))

import { db, withSuperAdmin } from '@beaconhs/db'
import { domainEventOutbox, tenants } from '@beaconhs/db/schema'
import { drainDomainEventOutbox } from './domain-event-outbox'

const tenantIds: string[] = []

afterAll(async () => {
  try {
    await withSuperAdmin(db, (tx) => tx.delete(tenants).where(inArray(tenants.id, tenantIds)))
  } finally {
    await Promise.all(state.pools.map((pool) => pool.end()))
  }
})

async function tenantWithEvents(count: number, at: Date) {
  const tenantId = randomUUID()
  tenantIds.push(tenantId)
  const rows = Array.from({ length: count }, () => {
    const id = randomUUID()
    const subjectId = randomUUID()
    return {
      id,
      tenantId,
      eventType: 'test.event',
      subjectId,
      dedupKey: id,
      payload: {
        web: {
          kind: 'module_flow' as const,
          subjectId,
          moduleKey: 'incidents',
          event: 'on_create' as const,
          actor: { userId: randomUUID(), membershipId: null, personId: null, timezone: 'UTC' },
        },
      },
      availableAt: at,
      createdAt: at,
    }
  })
  await withSuperAdmin(db, async (tx) => {
    await tx.insert(tenants).values({ id: tenantId, slug: tenantId, name: 'Outbox' })
    await tx.insert(domainEventOutbox).values(rows)
  })
  return { tenantId, ids: rows.map((row) => row.id) }
}

it("delivers a tenant's event while another tenant's failing backlog exceeds the batch", async () => {
  const noisy = await tenantWithEvents(60, new Date('2000-01-01T00:00:00Z'))
  for (const id of noisy.ids) state.failing.add(id)
  const quiet = await tenantWithEvents(1, new Date('2000-01-02T00:00:00Z'))

  const result = await drainDomainEventOutbox()

  // The noisy tenant still gets the slots nobody else needs.
  expect(result.claimed).toBe(20)
  const published = await withSuperAdmin(db, (tx) =>
    tx
      .select({ id: domainEventOutbox.id })
      .from(domainEventOutbox)
      .where(
        and(
          inArray(domainEventOutbox.tenantId, tenantIds),
          eq(domainEventOutbox.status, 'published'),
        ),
      ),
  )
  expect(published).toEqual([{ id: quiet.ids[0] }])
})
