import { randomUUID } from 'node:crypto'
import { afterAll, expect, it } from 'vitest'
import { createClient, type Database } from '@beaconhs/db'
import { people, tenants, trainingCourses, type ReportRuleGroup } from '@beaconhs/db/schema'
import type { AnalyticsEntity } from '../semantic'
import { discoverEntityMap } from './discover'
import { runBhql } from './execute'

const url = process.env.SUPERADMIN_DATABASE_URL
if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname))
  throw new Error('Deleted row tests require an isolated localhost database')
const admin = createClient({ url, max: 1 })
afterAll(() => admin.sql.end())

class Rollback extends Error {}

async function inRollback(run: (tx: Database, tenantId: string) => Promise<void>) {
  await admin.db
    .transaction(async (transaction) => {
      const tx = transaction as unknown as Database
      const tenantId = randomUUID()
      await tx.insert(tenants).values({ id: tenantId, slug: tenantId, name: 'Deleted rows' })
      await run(tx, tenantId)
      throw new Rollback()
    })
    .catch((error) => {
      if (!(error instanceof Rollback)) throw error
    })
}

/** The catalogue with one source limited to these values, as an app source is. */
function scoped(source: string, field: string, value: string[]): Record<string, AnalyticsEntity> {
  const map = discoverEntityMap()
  const baseFilter: ReportRuleGroup = { combinator: 'and', rules: [{ field, op: 'in', value }] }
  return { ...map, [source]: { ...map[source]!, baseFilter } }
}

async function rows(tx: Database, entityMap: Record<string, AnalyticsEntity>, stage: object) {
  const result = await runBhql(
    tx,
    { version: 'bhql/1', display: 'table', pivot: null, stages: [stage] },
    { entityMap },
  )
  return result.shape === 'flat' ? result.rows : []
}

const only = (op: string) => ({ combinator: 'and', rules: [{ field: 'deleted_at', op }] })

it('counts and groups only live rows inside the source scope', async () => {
  await inRollback(async (tx, tenantId) => {
    const course = (name: string, durationMinutes: number, deletedAt: Date | null = null) => ({
      tenantId,
      code: name,
      name: `${tenantId} ${name}`,
      deliveryType: 'online' as const,
      durationMinutes,
      deletedAt,
    })
    await tx
      .insert(trainingCourses)
      .values([
        course('a', 10),
        course('b', 20),
        course('deleted', 500, new Date()),
        course('elsewhere', 1000),
      ])
    const map = scoped(
      'training_courses',
      'name',
      ['a', 'b', 'deleted'].map((name) => `${tenantId} ${name}`),
    )
    const count = { source: 'training_courses', aggregations: [{ fn: 'count', alias: 'n' }] }
    expect(await rows(tx, map, count)).toEqual([{ n: 2 }])
    expect(await rows(tx, map, { ...count, filter: only('is_not_null') })).toEqual([{ n: 1 }])
    expect(
      await rows(tx, map, {
        ...count,
        breakouts: [
          { field: 'duration_minutes', alias: 'bin', bin: { kind: 'numeric', numBins: 2 } },
        ],
      }),
    ).toEqual([
      { bin: 1, n: 1 },
      { bin: 2, n: 1 },
    ])
    expect(
      await rows(tx, map, {
        source: 'training_courses',
        spine: { dimensions: [{ alias: 'c', source: 'training_courses' }] },
        aggregations: [{ fn: 'count', alias: 'n' }],
      }),
    ).toEqual([{ n: 2 }])
  })
})

it('shows only the name of a deleted record through a relation', async () => {
  await inRollback(async (tx, tenantId) => {
    const [gone, live] = [randomUUID(), randomUUID()]
    const phone = '555-0100'
    await tx.insert(people).values([
      { id: gone, tenantId, firstName: 'Gone', lastName: 'M', phone, deletedAt: new Date() },
      { id: live, tenantId, firstName: 'Live', lastName: 'M', phone },
    ])
    await tx.insert(people).values([
      { tenantId, firstName: 'A', lastName: tenantId, managerPersonId: gone },
      { tenantId, firstName: 'B', lastName: tenantId, managerPersonId: live },
    ])
    const map = scoped('people', 'last_name', [tenantId])
    const name = 'manager_person_id.first_name'
    expect(
      await rows(tx, map, {
        source: 'people',
        columns: ['first_name', name, 'manager_person_id.phone'],
        orderBy: [{ ref: 'first_name', direction: 'asc' }],
      }),
    ).toEqual([
      { first_name: 'A', [name]: 'Gone', 'manager_person_id.phone': null },
      { first_name: 'B', [name]: 'Live', 'manager_person_id.phone': phone },
    ])
    // Live records of a person or place that was archived keep their own group.
    const count = [{ fn: 'count', alias: 'n' }]
    const groups = { aggregations: count, orderBy: [{ ref: 'm', direction: 'asc' }] }
    const expected = [
      { m: 'Gone', n: 1 },
      { m: 'Live', n: 1 },
    ]
    expect(
      await rows(tx, map, {
        source: 'people',
        breakouts: [{ field: name, alias: 'm' }],
        ...groups,
      }),
    ).toEqual(expected)
    expect(
      await rows(tx, map, {
        source: 'people',
        spine: { dimensions: [{ alias: 'p', source: 'people' }] },
        breakouts: [{ field: `p.${name}`, alias: 'm' }],
        ...groups,
      }),
    ).toEqual(expected)
    expect(
      await rows(tx, map, {
        source: 'people',
        aggregations: count,
        filter: { combinator: 'and', rules: [{ field: name, op: 'eq', value: 'Gone' }] },
      }),
    ).toEqual([{ n: 1 }])
  })
})
