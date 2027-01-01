import { expect, it } from 'vitest'
import { explicitBriefWindow } from './window'
import { incidentsSource } from './sources/operations'

it('reports exact incident aggregates when records are truncated', async () => {
  const records = Array.from({ length: 5 }, (_, index) => ({
    id: `incident-${index}`,
    reference: `I-${index}`,
    title: `Incident ${index}`,
    type: 'injury',
    severity: index < 3 ? 'high' : 'low',
    status: 'open',
    description: '',
    immediateAction: null,
    lostTime: index < 4,
    occurredOn: '2026-10-13',
    site: null,
    department: null,
    reporter: null,
  }))
  const results = [
    records.slice(0, 3),
    [
      { severity: 'high', lostTime: true, count: 3 },
      { severity: 'low', lostTime: true, count: 1 },
      { severity: 'low', lostTime: false, count: 1 },
    ],
  ]
  let query = 0
  const tx = {
    select() {
      const result = results[query++]
      const builder: Record<string, unknown> = {}
      for (const method of ['from', 'leftJoin', 'where', 'orderBy', 'limit', 'groupBy'])
        builder[method] = () => builder
      builder.then = (resolve: (value: unknown) => unknown, reject: (error: unknown) => unknown) =>
        Promise.resolve(result).then(resolve, reject)
      return builder
    },
  }
  const window = explicitBriefWindow('2026-10-13', '2026-10-13', 'America/Toronto')
  const evidence = await incidentsSource.collect({
    ctx: { tenantId: 'tenant', isSuperAdmin: true } as never,
    tx: tx as never,
    window,
    params: {},
    scope: { departmentId: null },
    limit: 2,
  })
  expect(evidence.truncated).toBe(3)
  expect(evidence.records).toHaveLength(2)
  expect(evidence.facts[0]?.value).toBe('5')
  expect(evidence.facts[0]?.items?.reduce((total, item) => total + Number(item.value), 0)).toBe(5)
  expect(evidence.facts[1]?.value).toBe('4')
})
