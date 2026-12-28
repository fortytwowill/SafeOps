import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import type { RequestContext } from '@beaconhs/tenant'

const auth = vi.hoisted(() => ({ context: null as RequestContext | null }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/auth', () => ({ requireRequestContext: async () => auth.context }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', () => ({ redirect: vi.fn() }))
vi.mock('@/lib/audit', () => ({ recordAudit: vi.fn(), recordAuditInTransaction: vi.fn() }))
const probe = vi.hoisted(() => ({ test: vi.fn(async (_: unknown) => ({ ok: true })) }))
vi.mock('@beaconhs/integrations', async (original) => {
  const real = await original<typeof import('@beaconhs/integrations')>()
  return {
    ...real,
    getDestination: (key: string) => ({ ...real.getDestination(key)!, test: probe.test }),
  }
})

import { and, eq } from 'drizzle-orm'
import { createClient, withTenant } from '@beaconhs/db'
import { syncConnections, tenantIntegrations, tenants } from '@beaconhs/db/schema'
import { getConnector, sealSecret, unsealSecret } from '@beaconhs/sync'
import { createConnection, saveConfig } from './_actions'
import { saveOutbound, testOutbound } from './outbound/_actions'

const url = process.env.DATABASE_URL
const adminUrl = process.env.SUPERADMIN_DATABASE_URL
for (const value of [url, adminUrl]) {
  if (!value || !['localhost', '127.0.0.1'].includes(new URL(value).hostname)) {
    throw new Error('Stored secret tests require an isolated localhost database')
  }
}
const app = createClient({ url, max: 2 })
const admin = createClient({ url: adminUrl, max: 2 })
const tenantId = randomUUID()
const connectionId = randomUUID()
const automationId = randomUUID()

const server = {
  dbKind: 'postgres',
  host: 'db.customer.test',
  port: '5432',
  database: 'hr',
  username: 'reader',
  ssl: 'on',
}
const form = (values: Record<string, string>) => {
  const data = new FormData()
  for (const [key, value] of Object.entries(values)) data.append(key, value)
  return data
}

beforeAll(async () => {
  await admin.db.insert(tenants).values({ id: tenantId, slug: tenantId, name: 'Secrets' })
  auth.context = {
    tenantId,
    userId: randomUUID(),
    isSuperAdmin: false,
    permissions: new Set(['admin.integrations.manage']),
    membership: null,
    db: (run) => withTenant(app.db, tenantId, run),
  } as RequestContext
})
beforeEach(async () => {
  probe.test.mockClear()
  await admin.db.delete(syncConnections).where(eq(syncConnections.tenantId, tenantId))
  await admin.db.delete(tenantIntegrations).where(eq(tenantIntegrations.tenantId, tenantId))
  const saved = {
    config: { ...server, port: 5432, ssl: true },
    secrets: { password: sealSecret('customer-password') },
  }
  await admin.db.insert(syncConnections).values({
    id: connectionId,
    tenantId,
    connectorKey: 'database',
    name: 'HR',
    status: 'connected',
    ...saved,
  })
  await admin.db.insert(tenantIntegrations).values({
    id: automationId,
    tenantId,
    destinationKey: 'sql',
    triggerKey: 'training.class.completed',
    enabled: true,
    status: 'ready',
    ...saved,
  })
})
afterAll(async () => {
  await admin.db.delete(tenants).where(eq(tenants.id, tenantId))
  await app.sql.end()
  await admin.sql.end()
})

const connectionPassword = async () => {
  const [row] = await admin.db
    .select()
    .from(syncConnections)
    .where(eq(syncConnections.id, connectionId))
  const sealed = (row!.secrets as Record<string, { ciphertext: string; nonce: string }>).password
  return sealed ? unsealSecret(sealed) : null
}
const automation = async () => {
  const [row] = await admin.db
    .select()
    .from(tenantIntegrations)
    .where(eq(tenantIntegrations.id, automationId))
  const sealed = (row!.secrets as Record<string, { ciphertext: string; nonce: string }>).password
  return { enabled: row!.enabled, password: sealed ? unsealSecret(sealed) : null }
}

it('keeps a connection password only for the server it was entered for', async () => {
  await saveConfig(form({ id: connectionId, ...server, database: 'hr2' }))
  expect(await connectionPassword()).toBe('customer-password')

  await saveConfig(form({ id: connectionId, ...server, host: 'db.attacker.test' }))
  expect(await connectionPassword()).toBeNull()

  await saveConfig(form({ id: connectionId, ...server, password: 'typed-again' }))
  expect(await connectionPassword()).toBe('typed-again')
})

it('keeps an automation password only for the server it was entered for', async () => {
  const save = (values: Record<string, string>) =>
    saveOutbound(
      form({
        id: automationId,
        destinationKey: 'sql',
        triggerKey: 'training.class.completed',
        enabled: 'on',
        ...server,
        ...values,
      }),
    )
  await save({ database: 'hr2' })
  expect(await automation()).toEqual({ enabled: true, password: 'customer-password' })
  await save({ tlsCa: 'attacker certificate' })
  expect(await automation()).toEqual({ enabled: false, password: null })
})

it('does not test a newly typed server with the saved password', async () => {
  const secretsSent = async (values: Record<string, string>) => {
    await testOutbound(form({ id: automationId, destinationKey: 'sql', ...server, ...values }))
    return (probe.test.mock.lastCall![0] as { secrets: unknown }).secrets
  }
  expect(await secretsSent({})).toEqual({ password: 'customer-password' })
  expect(await secretsSent({ host: 'db.attacker.test' })).toEqual({})
  expect(await secretsSent({ host: 'db.attacker.test', password: 'mine' })).toEqual({
    password: 'mine',
  })
})

it('names a new connection after its connector, not after the request', async () => {
  await createConnection(form({ connectorKey: 'csv', name: 'N'.repeat(5000) }))
  const [created] = await admin.db
    .select()
    .from(syncConnections)
    .where(and(eq(syncConnections.tenantId, tenantId), eq(syncConnections.connectorKey, 'csv')))
  expect(created!.name).toBe(getConnector('csv')!.name)
})
