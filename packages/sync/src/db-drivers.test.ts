import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import test from 'node:test'
// @ts-expect-error This package compiles without Bun's types; `bun test` provides the module.
import { mock } from 'bun:test'

// The PostgreSQL case uses the real driver against the test database, without TLS; the
// MySQL and SQL Server cases replace the driver with one that emits its row events.
const realPostgres = (await import('postgres')).default
const testDb = process.env.DATABASE_URL ? new URL(process.env.DATABASE_URL) : null
mock.module('postgres', () => ({
  default: (options: Record<string, unknown>) => realPostgres({ ...options, ssl: false }),
}))

const row = { n: 1 }
let emitted = 0
let stopped = false

function emitRows(emitter: EventEmitter, event: string, count: number, end: string): void {
  queueMicrotask(() => {
    for (emitted = 0; emitted < count && !stopped; emitted++) emitter.emit(event, row)
    emitter.emit(end)
  })
}

mock.module('mysql2/promise', () => ({
  createConnection: async () => ({
    connection: {
      query: ({ sql }: { sql: string }) => {
        const query = new EventEmitter()
        emitRows(query, 'result', Number(sql), 'end')
        return query
      },
      destroy: () => {
        stopped = true
      },
    },
    end: async () => {},
  }),
}))

mock.module('mssql', () => ({
  ConnectionPool: class {
    async connect() {
      return {
        request: () => {
          const request = Object.assign(new EventEmitter(), {
            query: (sql: string) => emitRows(request, 'row', Number(sql), 'done'),
            cancel: () => {
              stopped = true
            },
          })
          return request
        },
        close: async () => {},
      }
    }
  },
}))

process.env.SYNC_DATABASE_HOST_ALLOWLIST = '127.0.0.1'
const { connectDb } = await import('./db-drivers')

function open(dbKind: 'postgres' | 'mysql' | 'mssql') {
  return connectDb({
    dbKind,
    host: '127.0.0.1',
    tlsServerName: 'localhost',
    port: testDb && dbKind === 'postgres' ? Number(testDb.port) : undefined,
    database: testDb?.pathname.slice(1) || 'd',
    username: testDb?.username || 'u',
    password: testDb?.password || 'p',
    ssl: true,
  })
}

test('PostgreSQL results are cut off at the row and byte limits', { skip: !testDb }, async () => {
  const conn = await open('postgres')
  const within = await conn.query('select g from generate_series(1, 1000) g')
  assert.equal(within.length, 1000)
  await assert.rejects(conn.query('select g from generate_series(1, 200000) g'), /200000 rows/)
  await conn.close()

  const wide = await open('postgres')
  await assert.rejects(
    wide.query("select repeat('x', 1000000) from generate_series(1, 200) g"),
    /128 MB/,
  )
  await wide.close()
})

for (const dbKind of ['mysql', 'mssql'] as const) {
  test(`${dbKind} results are cut off at the row limit, counted across queries`, async () => {
    stopped = false
    const conn = await open(dbKind)
    assert.equal((await conn.query('150000')).length, 150_000)
    await assert.rejects(conn.query('1000000'), /200000 rows/)
    assert.equal(stopped, true)
    assert.equal(emitted < 1_000_000, true)
    await conn.close()
  })
}
