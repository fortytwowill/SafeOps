import assert from 'node:assert/strict'
import test from 'node:test'
// @ts-expect-error This package compiles without Bun's types; `bun test` provides the module.
import { mock } from 'bun:test'
import type { ConnectorPullResult, ConnectorRunContext } from './types'

// The sources are replaced only for the made-up hosts below; other tests keep the real ones.
const long = 'n'.repeat(10_001)
const rows = [
  { id: '1', tag: 'T1', notes: 'short' },
  { id: '2', tag: 'T2', notes: long },
  { id: '3', tag: 'T3', notes: 'short' },
]

const queries: string[] = []

const drivers = await import('./db-drivers')
const connectDb = drivers.connectDb
mock.module('./db-drivers', () => ({
  ...drivers,
  connectDb: async (config: Parameters<typeof connectDb>[0]) =>
    config.host === 'templates.invalid'
      ? { query: async (sql: string) => (queries.push(sql), rows), close: async () => {} }
      : connectDb(config),
}))
const egress = await import('./egress')
const secureFetch = egress.secureFetch
mock.module('./egress', () => ({
  ...egress,
  secureFetch: async (...args: Parameters<typeof secureFetch>) =>
    String(args[0]).includes('failing.templates.invalid')
      ? new Response('x'.repeat(1_000_000), { status: 500 })
      : String(args[0]).includes('templates.invalid')
        ? new Response(JSON.stringify(rows))
        : secureFetch(...args),
}))

const { databaseConnector } = await import('./connectors/database')
const { httpJsonConnector } = await import('./connectors/http-json')

const values = { assetTag: '{{tag}}', name: '{{notes}}' }
const sources = [
  {
    connector: databaseConnector,
    config: {
      dbKind: 'postgres',
      host: 'templates.invalid',
      database: 'd',
      username: 'u',
      mappings: { equipment: { table: 't', idColumn: 'id', cursorColumn: 'id', values } },
    },
  },
  {
    connector: httpJsonConnector,
    config: {
      url: 'https://templates.invalid/rows',
      entity: 'equipment',
      idPath: 'id',
      mappingJson: JSON.stringify({ values }),
    },
  },
]

for (const { connector, config } of sources) {
  test(`${connector.key}: a row over a template limit is skipped and logged`, async () => {
    const warnings: string[] = []
    const pulled = (await connector.pull({
      config,
      secrets: {},
      since: null,
      log: (level: string, message: string) => {
        if (level === 'warn') warnings.push(message)
      },
    } as unknown as ConnectorRunContext)) as ConnectorPullResult

    assert.deepEqual(
      pulled.records.map((r) => r.externalId),
      ['1', '3'],
    )
    assert.equal(warnings.length, 1)
    assert.match(warnings[0]!, /"2".*field "name".*longer than 10000/)
    // A partial snapshot: the skipped record must not be archived as missing.
    assert.equal(pulled.mode, 'incremental')
    // Nor may the cursor move past it.
    assert.equal(pulled.nextCursor, undefined)
  })
}

test('a stored cursor value stays inside its SQL literal', async () => {
  const cursor = "\\' OR 1=1 -- é"
  const literals = {
    mysql: `_utf8mb4 X'${Buffer.from(cursor).toString('hex')}'`,
    mariadb: `_utf8mb4 X'${Buffer.from(cursor).toString('hex')}'`,
    postgres: "E'\\\\'' OR 1=1 -- é'",
    mssql: "'\\'' OR 1=1 -- é'",
  }
  for (const [dbKind, literal] of Object.entries(literals)) {
    queries.length = 0
    await databaseConnector.pull({
      config: { ...sources[0]!.config, dbKind },
      secrets: {},
      since: { 'equipment:t': cursor },
      log: () => {},
    } as unknown as ConnectorRunContext)
    assert.equal(queries.length, 1)
    assert.ok(queries[0]!.endsWith(`> ${literal}`), queries[0])
  }
})

test('an error page is not kept whole in the error message', async () => {
  const run = httpJsonConnector.pull({
    config: { ...sources[1]!.config, url: 'https://failing.templates.invalid/rows' },
    secrets: {},
    since: null,
    log: () => {},
  } as unknown as ConnectorRunContext)
  await assert.rejects(
    async () => run,
    (error: Error) => /^HTTP 500: x+$/.test(error.message) && error.message.length < 400,
  )
})
