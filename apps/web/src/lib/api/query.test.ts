import { expect, it, vi } from 'vitest'
import { PgDialect } from 'drizzle-orm/pg-core'
import type { SQL } from 'drizzle-orm'
import type { RequestContext } from '@beaconhs/tenant'
import { REPORT_ENTITIES } from '@beaconhs/reports/entities'

vi.mock('server-only', () => ({}))
vi.mock('@beaconhs/reports/server', () => ({
  augmentBeaconReportEntityWithCustomFields: async (_tx: unknown, entity: unknown) => entity,
}))
import { readEntityRows } from './query'

it('selects a repeated field once', async () => {
  const entity = REPORT_ENTITIES.find((e) => e.key === 'documents')!
  const field = entity.columns[0]!.key
  const queries: string[] = []
  const tx = {
    execute: async (query: SQL) => {
      queries.push(new PgDialect().sqlToQuery(query).sql)
      return []
    },
  }
  const ctx = {
    permissions: new Set(['*']),
    db: (run: (db: unknown) => unknown) => run(tx),
  } as unknown as RequestContext
  const read = async (fields: string) => {
    queries.length = 0
    await readEntityRows(ctx, entity, new URLSearchParams({ fields }))
    return [...queries]
  }
  const once = await read(field)
  expect(once.length).toBeGreaterThan(0)
  expect(await read(Array(500).fill(field).join(','))).toEqual(once)
})
