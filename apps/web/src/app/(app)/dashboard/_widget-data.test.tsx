import { describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { NextIntlClientProvider } from 'next-intl'
import type { DashboardMetrics } from './_metrics'
import { WIDGETS } from './_widget-registry'
import { canSeeWidget } from './_widget-access'
import { isOperationalWidget } from './_operational-widgets'

vi.mock('server-only', () => ({}))
vi.mock('../equipment/_actions', () => ({ checkInEquipment: () => {} }))
vi.mock('./_quick-actions', () => ({ QuickActions: () => null }))
vi.mock('@/i18n/generated', () => ({
  GeneratedValue: ({ value }: { value: unknown }) => value,
  GeneratedText: ({ id }: { id: string }) => id,
  useGeneratedTranslations: () => (key: string, values?: object) =>
    key + (values ? JSON.stringify(values) : ''),
  useGeneratedValueTranslations: () => (value: string) => value,
}))
// The operational widgets load their own data on the server; only their ids matter here.
vi.mock('./_operational-widgets', () => ({
  isOperationalWidget: (id: string) =>
    ['skills-', 'equipment-maintenance', 'equipment-gps'].some((prefix) => id.startsWith(prefix)),
}))
import { widgetData } from './_widget-data'
import { WidgetCard } from './_widget-views'

const trend = [1, 2, 3]
const metrics = {
  canCheckEquipmentInOut: true,
  incidents30: 41,
  incidentsPrev30: 42,
  openCAs: 43,
  overdueCAs: 44,
  submissionsToday: 45,
  expiringCertsCount: 46,
  monitoredSessionsActive: 47,
  ppeOpenIssues: 48,
  ppeInspectionsOverdue: 49,
  peopleCount: 50,
  inspectionsThisMonth: 51,
  vehicleLogStatus: {
    loggedDays: 1,
    importedDays: 2,
    conflictDays: 3,
    businessKm: 4,
    personalKm: 5,
    totalKm: 9,
  },
  trir: { value: 1, recordableCount: 2, hoursWorked: 3000, periodLabel: 'x', prevValue: 2, trend },
  dart: { value: 1, dartCount: 2, hoursWorked: 3000, prevValue: 2, trend },
  trainingCompliancePct: 80,
  trainingComplianceCounts: { completed: 8, total: 10 },
  trainingComplianceTrend: trend,
  documentCompliancePct: 70,
  documentComplianceCounts: { acknowledged: 7, expected: 10 },
  documentComplianceTrend: trend,
  openCAAgingDays: 5,
  openCABuckets: { lt7: 1, lt30: 2, lt60: 3, ge60: 4 },
  daysSinceLastRecordable: 12,
  lastRecordableAt: new Date('2026-09-01T12:00:00Z'),
  severityDistribution: {
    fatality: 0,
    lostTime: 1,
    medicalAid: 2,
    firstAid: 3,
    nearMiss: 4,
    noInjury: 5,
    propertyDamage: 6,
  },
  recentIncidents: [],
  dueCAs: [],
  myInbox: [],
  topSitesByIncidents: [{ siteId: null, siteName: 'North yard', incidents: 3 }],
  topOverdueCAs: [
    { id: 'a', reference: 'CA-1', title: 'Fix rail', dueOn: '2026-09-01', daysOverdue: 30 },
  ],
  expiringTraining30d: [
    {
      personId: 'p',
      personName: 'Colleague Name',
      courseName: 'First Aid',
      expiresOn: '2026-10-10',
    },
  ],
  myPersonId: 'me',
  latestBriefs: [],
  myPpe: [],
  canInspectOtherPpe: false,
  myEquipment: [],
  myCompliance: {
    linked: true,
    total: 1,
    completed: 1,
    overdue: 0,
    dueSoon: 0,
    pending: 0,
    percent: 100,
    currentPeriod: [],
    documents: { total: 1, completed: 1, outstanding: 0 },
    correctiveActions: { open: 0, overdue: 0, dueSoon: 0, items: [] },
  },
  inProgressEntries: [],
} as unknown as DashboardMetrics

const cardIds = Object.keys(WIDGETS).filter((id) => !isOperationalWidget(id))

describe('the metrics a dashboard card sends to the browser', () => {
  it('holds only personal fields for a worker without organization read access', () => {
    const worker = { isSuperAdmin: false, permissions: new Set<string>() } as never
    const sent = new Set(
      cardIds
        .filter((id) => canSeeWidget(worker, id))
        .flatMap((id) => Object.keys(widgetData(id, metrics))),
    )
    expect([...sent].sort()).toEqual([
      'canCheckEquipmentInOut',
      'canInspectOtherPpe',
      'inProgressEntries',
      'myCompliance',
      'myEquipment',
      'myInbox',
      'myPersonId',
      'myPpe',
    ])
  })

  it.each(cardIds)('gives %s everything its card shows', (id) => {
    const render = (data: Partial<DashboardMetrics>) =>
      renderToStaticMarkup(
        <NextIntlClientProvider locale="en" timeZone="UTC" messages={{}} onError={() => {}}>
          <WidgetCard widgetId={id} data={data} todayIso="2026-10-01" />
        </NextIntlClientProvider>,
      )
    expect(render(widgetData(id, metrics))).toBe(render(metrics))
  })
})
