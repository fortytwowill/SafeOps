import assert from 'node:assert/strict'
import test, { after } from 'node:test'
// @ts-expect-error This package compiles without Bun's types; `bun test` provides the module.
import { mock } from 'bun:test'
import type { Connector, ConnectorRunContext } from './types'

// An API that always has another page, each just inside the per-response limit.
const notes = 'n'.repeat(7 * 1024 * 1024)
let pages = 0
const egress = { ...(await import('./egress')) }
mock.module('./egress', () => ({
  ...egress,
  secureFetch: async () => {
    pages += 1
    return Response.json({
      records: [{ id: String(pages), first_name: 'Ada', last_name: 'Lovelace', notes }],
      next_cursor: `page-${pages}`,
    })
  },
}))
after(() => mock.module('./egress', () => egress))

const { httpJsonConnector } = await import('./connectors/http-json')
const { nangoConnector } = await import('./connectors/nango')

const sources: { connector: Connector; config: Record<string, unknown> }[] = [
  {
    connector: httpJsonConnector,
    config: {
      url: 'https://api.invalid/people',
      entity: 'people',
      recordsPath: 'records',
      nextCursorPath: 'next_cursor',
      cursorParam: 'cursor',
      maxPages: 50,
      mappingJson: '{"firstName":"first_name","lastName":"last_name"}',
    },
  },
  {
    connector: nangoConnector,
    config: { connectionId: 'c1', integrationId: 'hr', models: { people: 'Employee' } },
  },
]

for (const { connector, config } of sources) {
  test(`${connector.key} stops a pull at the total size limit`, async () => {
    pages = 0
    const ctx: ConnectorRunContext = {
      tenantId: 'tenant',
      connectionId: 'sync',
      config,
      secrets: { secretKey: 'own-key' },
      log: () => {},
    }
    await assert.rejects(connector.pull(ctx), /more than 128 MB/)
    assert.equal(pages, 19)
  })
}
