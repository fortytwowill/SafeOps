import { beforeEach, expect, it, vi } from 'vitest'
import type { RequestContext } from '@beaconhs/tenant'

const mocks = vi.hoisted(() => ({
  context: vi.fn(),
  definition: vi.fn(),
  definitions: vi.fn(async () => []),
}))
vi.mock('server-only', () => ({}))
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(`redirect ${to}`)
  },
  notFound: () => {
    throw new Error('not found')
  },
}))
vi.mock('@/lib/auth', () => ({ requireRequestContext: mocks.context }))
vi.mock('@/i18n/generated.server', () => ({
  getGeneratedTranslations: async () => (key: string) => key,
  getEnumLabels: async () => (key: string) => key,
}))
vi.mock('./_definitions', () => ({
  loadVisibleDefinitions: mocks.definitions,
  loadDefinitionById: mocks.definition,
}))
vi.mock('./_viewer/viewer.client', () => ({ BeaconReportViewer: () => null }))
vi.mock('./_delete-report-button.client', () => ({ DeleteReportButton: () => null }))
vi.mock('./_nav', () => ({ ReportsSubNav: () => null }))

import ReportPage from './definitions/[id]/page'
import ReportsPage from './page'
import { runReportForViewer } from './_run'

const id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const member = (...permissions: string[]) => {
  const ctx = {
    tenantId: id,
    locale: 'en',
    isSuperAdmin: false,
    permissions: new Set(permissions),
    db: vi.fn(async () => {
      throw new Error('ran the report')
    }),
  } as unknown as RequestContext
  mocks.context.mockResolvedValue(ctx)
  return ctx
}
const list = () => ReportsPage({ searchParams: Promise.resolve({}) })
const open = () => ReportPage({ params: Promise.resolve({ id }) })

beforeEach(() => vi.clearAllMocks())

it.each([
  ['briefs.read', '/reports/briefs'],
  ['reports.schedule', '/reports/schedules'],
])('sends a member with only %s away from the report list', async (permission, home) => {
  member(permission)
  await expect(list()).rejects.toThrow(`redirect ${home}`)
  expect(mocks.definitions).not.toHaveBeenCalled()
})

it.each(['briefs.read', 'briefs.manage', 'reports.schedule'])(
  'does not open or run a report for a member with only %s',
  async (permission) => {
    const ctx = member(permission)
    await expect(open()).rejects.toThrow('reports.read')
    expect(mocks.definition).not.toHaveBeenCalled()
    await expect(runReportForViewer(ctx, {} as never)).rejects.toThrow('reports.read')
    expect(ctx.db).not.toHaveBeenCalled()
  },
)

it.each(['reports.read', 'reports.builder'])('runs reports for %s', async (permission) => {
  const ctx = member(permission)
  await expect(list()).resolves.toBeDefined()
  // The page looks the report up, so its links in the list work for this member.
  await expect(open()).rejects.toThrow('not found')
  expect(mocks.definition).toHaveBeenCalled()
  // Past the gate: the fake database is reached and its error is reported as a result.
  expect((await runReportForViewer(ctx, {} as never)).error).toBe('ran the report')
})
