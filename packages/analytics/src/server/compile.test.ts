import { PgDialect } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'
import type { BhqlExpr, BhqlQuery } from '@beaconhs/db/schema'
import { parseBhqlQuery } from '../ast-schema'
import { compileBhql } from './compile'
import { discoverEntityMap, scopedFormAppEntity } from './discover'

const entityMap = discoverEntityMap()

describe('analytics entity discovery', () => {
  it('keeps first-class tables ahead of same-key report projections', () => {
    expect(entityMap.corrective_actions?.table).toBe('corrective_actions')
    expect(
      entityMap.corrective_actions?.columns.some((column) => column.key === 'created_at'),
    ).toBe(true)
    expect(entityMap.compliance_status?.table).toBe('compliance_status')
    expect(
      entityMap.compliance_status?.relations?.some((relation) => relation.via === 'obligation_id'),
    ).toBe(true)
  })
})
const dialect = new PgDialect()
const show = (label: string, q: BhqlQuery) => {
  it(label, () => {
    const parsed = parseBhqlQuery(q, entityMap)
    const compiled = compileBhql(parsed, { entityMap })
    const query = dialect.sqlToQuery(compiled.sql)

    expect(query.sql.trim()).not.toBe('')
    expect(compiled.columns.length).toBeGreaterThan(0)
    expect(compiled.columns.every((column) => column.key.length > 0)).toBe(true)
  })
}

// 1) TRIR by month — recordables (incidents) ÷ hours (incident_hours_periods) × 200000
show('TRIR by month (cross-source)', {
  version: 'bhql/1',
  display: 'table',
  pivot: null,
  stages: [
    {
      source: 'incidents',
      breakouts: [
        { field: 'occurred_at', alias: 'month', bin: { kind: 'temporal', unit: 'month' } },
      ],
      aggregations: [
        {
          fn: 'count',
          alias: 'recordable',
          filter: {
            combinator: 'and',
            rules: [{ field: 'severity', op: 'eq', value: 'lost_time' }],
          },
        },
        {
          kind: 'calc',
          alias: 'trir',
          numerator: 'recordable',
          denominator: 'hours',
          multiplier: 200000,
        },
      ],
      joinedSources: [
        {
          source: 'incident_hours_periods',
          measures: [{ fn: 'sum', field: 'total_hours', alias: 'hours' }],
          on: [
            { breakout: 'month', field: 'period_start', bin: { kind: 'temporal', unit: 'month' } },
          ],
        },
      ],
    },
  ],
})

// 1b) Numeric histogram — equal-width buckets over a numeric column
show('Numeric binning (histogram)', {
  version: 'bhql/1',
  display: 'table',
  pivot: null,
  stages: [
    {
      source: 'incident_hours_periods',
      breakouts: [
        { field: 'total_hours', alias: 'hours_bucket', bin: { kind: 'numeric', numBins: 10 } },
      ],
      aggregations: [{ fn: 'count', alias: 'periods' }],
    },
  ],
})

// 1c) Tag analytics — unnest a jsonb array column, group by element
show('Top journal tags (jsonb unnest)', {
  version: 'bhql/1',
  display: 'table',
  pivot: null,
  stages: [
    {
      source: 'journal_entries',
      breakouts: [{ field: 'tags_cache', alias: 'tag', unnest: 'jsonb' }],
      aggregations: [{ fn: 'count', alias: 'entries' }],
      orderBy: [{ ref: 'entries', direction: 'desc' }],
      limit: 20,
    },
  ],
})

// 2) Org-wide scalar TRIR (no grain → CROSS JOIN of two single-row aggregates)
show('TRIR scalar (no grain)', {
  version: 'bhql/1',
  display: 'table',
  pivot: null,
  stages: [
    {
      source: 'incidents',
      aggregations: [
        { fn: 'count', alias: 'recordable' },
        {
          kind: 'calc',
          alias: 'trir',
          numerator: 'recordable',
          denominator: 'hours',
          multiplier: 200000,
        },
      ],
      joinedSources: [
        {
          source: 'incident_hours_periods',
          measures: [{ fn: 'sum', field: 'total_hours', alias: 'hours' }],
          on: [],
        },
      ],
    },
  ],
})

// 3) Training matrix — view-free rebuild of report_training_matrix (people ×
//    courses ⟕ latest training record → coverage status). Must match the view.
const cd: BhqlExpr = { ex: 'call', fn: 'current_date', args: [] }
show('Training matrix (spine, view-free)', {
  version: 'bhql/1',
  display: 'pivot',
  pivot: {
    rows: [{ breakout: 'person_name' }],
    columns: [{ breakout: 'course_name' }],
    values: [{ measure: 'coverage_status' }],
  },
  stages: [
    {
      source: 'people',
      spine: {
        dimensions: [
          {
            alias: 'p',
            source: 'people',
            filter: {
              combinator: 'and',
              rules: [
                { field: 'status', op: 'eq', value: 'active' },
                { field: 'deleted_at', op: 'is_null' },
              ],
            },
          },
          {
            alias: 'c',
            source: 'training_courses',
            filter: { combinator: 'and', rules: [{ field: 'deleted_at', op: 'is_null' }] },
          },
        ],
        facts: [
          {
            alias: 'tr',
            source: 'training_records',
            on: [
              { field: 'person_id', equals: 'p.id' },
              { field: 'course_id', equals: 'c.id' },
            ],
            filter: { combinator: 'and', rules: [{ field: 'deleted_at', op: 'is_null' }] },
            latestBy: [{ ref: 'completed_on', direction: 'desc' }],
          },
        ],
      },
      breakouts: [
        {
          alias: 'person_name',
          expr: {
            ex: 'call',
            fn: 'concat',
            args: [
              { ex: 'field', field: 'p.last_name' },
              { ex: 'lit', value: ', ' },
              { ex: 'field', field: 'p.first_name' },
            ],
          },
        },
        { alias: 'course_name', field: 'c.name' },
      ],
      aggregations: [
        {
          kind: 'expr',
          alias: 'coverage_status',
          expr: {
            ex: 'agg',
            fn: 'min',
            arg: {
              ex: 'case',
              branches: [
                {
                  when: { ex: 'isnull', arg: { ex: 'field', field: 'tr.id' } },
                  then: { ex: 'lit', value: null },
                },
                {
                  when: { ex: 'isnull', arg: { ex: 'field', field: 'tr.expires_on' } },
                  then: { ex: 'lit', value: 'valid' },
                },
                {
                  when: {
                    ex: 'compare',
                    op: '<',
                    left: { ex: 'field', field: 'tr.expires_on' },
                    right: cd,
                  },
                  then: { ex: 'lit', value: 'expired' },
                },
                {
                  when: {
                    ex: 'compare',
                    op: '<=',
                    left: { ex: 'field', field: 'tr.expires_on' },
                    right: { ex: 'arith', op: '+', left: cd, right: { ex: 'lit', value: 90 } },
                  },
                  then: { ex: 'lit', value: 'expiring' },
                },
              ],
              else: { ex: 'lit', value: 'valid' },
            },
          },
        },
      ],
      orderBy: [
        { ref: 'person_name', direction: 'asc' },
        { ref: 'course_name', direction: 'asc' },
      ],
    },
  ],
})

describe('expression result types', () => {
  it.each([false, true])(
    'preserves text, dates, booleans and numeric values with joined sources = %s',
    (joined) => {
      const query: BhqlQuery = {
        version: 'bhql/1',
        display: 'table',
        pivot: null,
        stages: [
          {
            source: 'training_records',
            aggregations: [
              {
                kind: 'expr',
                alias: 'status',
                expr: {
                  ex: 'agg',
                  fn: 'min',
                  arg: {
                    ex: 'case',
                    branches: [
                      {
                        when: { ex: 'isnull', arg: { ex: 'field', field: 'expires_on' } },
                        then: { ex: 'lit', value: 'valid' },
                      },
                    ],
                    else: { ex: 'lit', value: 'expired' },
                  },
                },
              },
              {
                kind: 'expr',
                alias: 'expiry',
                expr: { ex: 'agg', fn: 'max', arg: { ex: 'field', field: 'expires_on' } },
              },
              { kind: 'expr', alias: 'flag', expr: { ex: 'lit', value: true } },
              { kind: 'expr', alias: 'quantity', expr: { ex: 'lit', value: 3 } },
            ],
            ...(joined
              ? {
                  joinedSources: [
                    {
                      source: 'training_skill_assignments',
                      on: [],
                      measures: [{ fn: 'count', alias: 'tickets' }],
                    },
                  ],
                }
              : {}),
          },
        ],
      }
      const compiled = compileBhql(parseBhqlQuery(query, entityMap), { entityMap })
      const type = (key: string) => compiled.columns.find((column) => column.key === key)?.dataType
      expect(type('status')).toBe('string')
      expect(type('expiry')).toBe('date')
      expect(type('flag')).toBe('boolean')
      expect(type('quantity')).toBe('number')
    },
  )
})

it('rejects filters that reference unknown fields instead of silently dropping them', () => {
  const query: BhqlQuery = {
    version: 'bhql/1',
    display: 'table',
    pivot: null,
    stages: [
      {
        source: 'incidents',
        filter: { combinator: 'and', rules: [{ field: 'missing_column', op: 'eq', value: 'x' }] },
        aggregations: [{ fn: 'count', alias: 'incidents' }],
      },
    ],
  }
  const parsed = parseBhqlQuery(query, entityMap)
  expect(() => compileBhql(parsed, { entityMap })).toThrow('Unknown filter field "missing_column"')
})

it('preserves inferred type for expression breakouts', () => {
  const query: BhqlQuery = {
    version: 'bhql/1',
    display: 'table',
    pivot: null,
    stages: [
      {
        source: 'incidents',
        breakouts: [{ alias: 'is_open', expr: { ex: 'lit', value: true } }],
        aggregations: [{ fn: 'count', alias: 'incidents' }],
      },
    ],
  }
  const compiled = compileBhql(parseBhqlQuery(query, entityMap), { entityMap })
  expect(compiled.columns.find((column) => column.key === 'is_open')?.dataType).toBe('boolean')
})

it('uses hashable null-safe keys for FULL OUTER JOIN grain equality', () => {
  const query: BhqlQuery = {
    version: 'bhql/1',
    display: 'table',
    pivot: null,
    stages: [
      {
        source: 'incidents',
        breakouts: [{ field: 'severity', alias: 'severity' }],
        aggregations: [{ fn: 'count', alias: 'incidents' }],
        joinedSources: [
          {
            source: 'incidents',
            measures: [{ fn: 'count', alias: 'other_incidents' }],
            on: [{ breakout: 'severity', field: 'severity' }],
          },
        ],
      },
    ],
  }
  const parsed = parseBhqlQuery(query, entityMap)
  const compiled = dialect.sqlToQuery(compileBhql(parsed, { entityMap }).sql)
  expect(compiled.sql).toContain('FULL OUTER JOIN')
  expect(compiled.sql).toContain("THEN 'N' ELSE 'V' ||")
  expect(compiled.sql).not.toContain('IS NOT DISTINCT FROM')
})

it('compiles report subqueries as sources, not physical table names', () => {
  const query = compileBhql(
    parseBhqlQuery(
      {
        version: 'bhql/1',
        display: 'table',
        pivot: null,
        stages: [
          {
            source: 'monitored_sessions',
            breakouts: [{ field: 'monitor_status', alias: 'status' }],
            aggregations: [{ fn: 'count', alias: 'sessions' }],
          },
        ],
      },
      entityMap,
    ),
    { entityMap },
  )
  const sql = dialect.sqlToQuery(query.sql).sql
  expect(sql).toContain('FROM (')
  expect(sql).not.toContain('FROM "report_monitored_sessions"')
})

describe('spine sources', () => {
  it('emits joins that reference a fact alias after that fact is introduced', () => {
    const records = entityMap.training_records!
    const entities = {
      ...entityMap,
      training_records: {
        ...records,
        relations: [
          ...(records.relations ?? []),
          { via: 'person_id', target: 'people', foreignColumn: 'id', label: 'Person' },
        ],
      },
    }
    const query: BhqlQuery = {
      version: 'bhql/1',
      display: 'table',
      pivot: null,
      stages: [
        {
          source: 'people',
          spine: {
            dimensions: [{ alias: 'p', source: 'people' }],
            facts: [
              {
                alias: 'f1',
                source: 'training_records',
                on: [{ field: 'person_id', equals: 'p.id' }],
              },
              {
                alias: 'f2',
                source: 'training_records',
                on: [{ field: 'person_id', equals: 'f1.person_id.first_name' }],
              },
            ],
          },
          breakouts: [
            { alias: 'name', field: 'f2.id' },
            { alias: 'person_first_name', field: 'f1.person_id.first_name' },
          ],
          filter: {
            combinator: 'and',
            rules: [{ field: 'f1.person_id.first_name', op: 'eq', value: 'Ava' }],
          },
          aggregations: [{ fn: 'count', alias: 'records' }],
        },
      ],
    }
    const parsed = parseBhqlQuery(query, entities)
    const sql = dialect.sqlToQuery(compileBhql(parsed, { entityMap: entities }).sql).sql
    expect(sql.indexOf(') "f1" ON true')).toBeLessThan(
      sql.indexOf('LEFT JOIN "people" "n_f1__person_id"'),
    )
    expect(sql).toContain('"n_f1__person_id"."first_name" =')
    expect(sql.indexOf('LEFT JOIN "people" "n_f1__person_id"')).toBeLessThan(
      sql.indexOf(') "f2" ON true'),
    )
  })

  it('keeps a Builder app source inside that app, as a dimension and as a fact', () => {
    const app = scopedFormAppEntity('11111111-1111-4111-8111-111111111111')!
    const other = scopedFormAppEntity('22222222-2222-4222-8222-222222222222')!
    const entities = { ...entityMap, [app.key]: app, [other.key]: other }
    const parsed = parseBhqlQuery(
      {
        version: 'bhql/1',
        display: 'table',
        pivot: null,
        stages: [
          {
            source: 'people',
            spine: {
              dimensions: [
                { alias: 'p', source: 'people' },
                {
                  alias: 'a',
                  source: app.key,
                  filter: {
                    combinator: 'or',
                    rules: [
                      { field: 'status', op: 'eq', value: 'submitted' },
                      { field: 'status', op: 'eq', value: 'closed' },
                    ],
                  },
                },
              ],
              facts: [
                {
                  alias: 'f',
                  source: other.key,
                  on: [{ field: 'subject_person_id', equals: 'p.id' }],
                },
              ],
            },
            breakouts: [{ alias: 'status', field: 'a.status' }],
            aggregations: [{ fn: 'count', alias: 'responses' }],
          },
        ],
      },
      entities,
    )
    const query = dialect.sqlToQuery(compileBhql(parsed, { entityMap: entities }).sql)
    const scope = (alias: string) =>
      query.params[
        Number(new RegExp(`"${alias}"."template_id"[^$]*\\$(\\d+)`).exec(query.sql)?.[1]) - 1
      ]
    expect(scope('a')).toBe('11111111-1111-4111-8111-111111111111')
    expect(scope('f_src')).toBe('22222222-2222-4222-8222-222222222222')
    // The caller's OR must not reach around the scope.
    expect(query.sql).toMatch(/"a"\."template_id"[^)]*\)+ AND \(/)
  })
})
