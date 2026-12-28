import { beforeEach, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ context: vi.fn(), members: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/auth', () => ({ requireRequestContext: mocks.context }))
vi.mock('@/i18n/generated.server', () => ({
  getGeneratedTranslations: async () => (key: string) => key,
}))
vi.mock('../_nav', () => ({ ReportsSubNav: () => null }))
vi.mock('./_schedule-list.client', () => ({ BeaconScheduleList: () => null }))
vi.mock('./_new-schedule-drawer.client', () => ({ NewScheduleDrawerForm: () => null }))
vi.mock('../_definitions', () => ({ loadVisibleDefinitions: async () => [] }))
vi.mock('@/lib/report-catalog', () => ({
  loadAuthorizedReportCatalogInTransaction: async () => ({ entities: [] }),
}))
import ReportSchedulesPage from './page'

const row = {
  id: 'schedule-1',
  name: 'Weekly',
  recipientUserIds: ['user-1'],
  recipientEmails: ['outside@client.test'],
  filters: { person: 'secret-filter' },
  emailSubject: 'secret-subject',
  emailMessage: 'secret-message',
}
/** Answers a query by its selected columns: schedules, their count, or the members. */
function select(columns?: Record<string, unknown>) {
  const rows = !columns
    ? [row]
    : 'value' in columns
      ? [{ value: 1 }]
      : (mocks.members(), [{ userId: 'user-1', name: 'Ana', email: 'ana@tenant.test' }])
  const query: object = new Proxy(
    {},
    {
      get: (_target, key) =>
        key === 'then' ? (done: (value: unknown) => void) => done(rows) : () => query,
    },
  )
  return query
}
async function open(permission: string) {
  mocks.context.mockResolvedValue({
    tenantId: 'tenant-1',
    isSuperAdmin: false,
    permissions: new Set([permission]),
    timezone: 'UTC',
    db: (run: (tx: unknown) => unknown) => run({ select }),
  })
  return JSON.stringify(
    await ReportSchedulesPage({ searchParams: Promise.resolve({ drawer: 'new' }) }),
  )
}
beforeEach(() => vi.clearAllMocks())

it('sends a reader neither the members nor the recipients and message of a schedule', async () => {
  const page = await open('reports.read')
  expect(page).toContain('Weekly')
  expect(page).not.toMatch(/ana@tenant|outside@client|secret-/)
  expect(mocks.members).not.toHaveBeenCalled()
})

it('gives the form its members when the reader may schedule', async () => {
  const page = await open('reports.schedule')
  expect(page).toContain('ana@tenant.test')
  expect(page).toContain('outside@client.test')
  expect(mocks.members).toHaveBeenCalledOnce()
})
