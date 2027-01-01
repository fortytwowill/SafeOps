import { beforeEach, describe, expect, it, vi } from 'vitest'
import { runReportWithControls } from './actions'

// Plain stub, not vi.fn: vitest reports errors thrown from a vi.fn as test failures
// even when the code under test catches them.
const runner = vi.hoisted(() => ({ calls: 0, impl: async (): Promise<unknown> => undefined }))

vi.mock('@/lib/auth', () => ({
  requireRequestContext: async () => ({
    tenantId: 't1',
    db: async (fn: (tx: unknown) => unknown) => await fn({}),
  }),
}))
vi.mock('@beaconhs/tenant', () => ({ assertCan: () => undefined }))
vi.mock('@/lib/report-catalog', () => ({
  loadAuthorizedReportCatalogInTransaction: async () => ({}),
}))
vi.mock('../_definitions', () => ({
  loadDefinitionById: async () => ({ query: { entity: 'e' }, layout: undefined }),
}))
vi.mock('@beaconhs/reports', () => ({
  assertBoundedReportFilters: () => undefined,
  reportEntity: () => ({}),
  reportColumn: (_entity: unknown, column: string) => (column === 'bad' ? null : {}),
}))
vi.mock('../_run', () => ({
  applyRuntimeSortOverride: (query: unknown) => query,
  DOCUMENT_PREVIEW_MAX_ROWS: 100,
}))
vi.mock('@beaconhs/reports/server', () => ({
  runBeaconReport: () => {
    runner.calls += 1
    return runner.impl()
  },
}))

const FALLBACK = 'The report could not be run. Check the report settings and try again.'

describe('runReportWithControls errors', () => {
  beforeEach(() => {
    runner.calls = 0
    runner.impl = async () => undefined
  })

  it('returns the safe fallback, not the raw SQL, for a wrapped database error', async () => {
    runner.impl = async () => {
      throw Object.assign(new Error('Failed query: select "x" from "incidents" params: '), {
        cause: Object.assign(new Error('column "x" does not exist'), { code: '42703' }),
      })
    }

    const out = await runReportWithControls('d1', { filters: null, groupBy: null })

    expect(out).toEqual({ ok: false, error: FALLBACK })
  })

  it('passes a plain validation message through unchanged', async () => {
    const out = await runReportWithControls('d1', { filters: null, groupBy: 'bad' })

    expect(out).toEqual({ ok: false, error: 'Choose an available group field.' })
    expect(runner.calls).toBe(0)
  })
})
