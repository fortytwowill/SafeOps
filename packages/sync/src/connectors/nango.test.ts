import assert from 'node:assert/strict'
import test, { after, beforeEach } from 'node:test'
// @ts-expect-error This package compiles without Bun's types; `bun test` provides the module.
import { mock } from 'bun:test'
import type { ConnectorRunContext } from '../types'

// Stands in for the Nango API: it serves any connection of the project to the project key.
let owner: Record<string, unknown> = {}
let requested: string[] = []
const egress = { ...(await import('../egress')) }
mock.module('../egress', () => ({
  ...egress,
  secureFetch: async (url: URL) => {
    requested.push(url.pathname)
    return Response.json(
      url.pathname === '/records'
        ? { records: [{ id: '1', first_name: 'Ada', last_name: 'Lovelace' }], next_cursor: null }
        : { connection_id: 'c1', ...owner },
    )
  },
}))
const { nangoConnector } = await import('./nango')

const priorKey = process.env.NANGO_SECRET_KEY
after(() => {
  mock.module('../egress', () => egress)
  if (priorKey === undefined) delete process.env.NANGO_SECRET_KEY
  else process.env.NANGO_SECRET_KEY = priorKey
})
beforeEach(() => {
  process.env.NANGO_SECRET_KEY = 'platform-key'
  requested = []
})

const context = (secrets: { secretKey?: string } = {}): ConnectorRunContext => ({
  tenantId: 'tenant-a',
  connectionId: 'sync-1',
  config: { connectionId: 'c1', integrationId: 'bamboohr', models: { people: 'Employee' } },
  secrets,
  log: () => {},
})

async function pulled(ctx: ConnectorRunContext): Promise<number> {
  const result = await nangoConnector.pull(ctx)
  return Array.isArray(result) ? result.length : result.records.length
}
const live = async (ctx: ConnectorRunContext) => (await nangoConnector.test!(ctx)).ok

test('the platform key never reads a connection another tenant authorised', async () => {
  for (const other of [
    { tags: { end_user_id: 'tenant-b' } },
    { end_user: { id: 'tenant-b' } },
    { end_user: null, tags: {} },
  ]) {
    owner = other
    await assert.rejects(nangoConnector.pull(context()), /not authorized by this organization/)
    assert.equal(await live(context()), false)
  }
  assert.equal(requested.includes('/records'), false)
})

test('the platform key reads a connection this tenant authorised', async () => {
  for (const own of [{ tags: { end_user_id: 'tenant-a' } }, { end_user: { id: 'tenant-a' } }]) {
    owner = own
    assert.equal(await pulled(context()), 1)
    assert.equal(await live(context()), true)
  }
})

test("a tenant's own Nango key reads any connection of its own project", async () => {
  owner = {}
  const own = context({ secretKey: 'own-key' })
  assert.equal(await pulled(own), 1)
  assert.equal(await live(own), true)
})
