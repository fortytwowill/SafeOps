import type { DashboardMetrics } from './_metrics'

// WidgetCard is a client component, so everything in its `data` prop reaches the
// browser. Each widget lists the metrics its card reads; nothing else is sent.
const WIDGET_FIELDS: Record<string, readonly (keyof DashboardMetrics)[]> = {
  'kpi-trir': ['trir'],
  'kpi-dart': ['dart'],
  'kpi-training-compliance': [
    'trainingCompliancePct',
    'trainingComplianceCounts',
    'trainingComplianceTrend',
  ],
  'kpi-document-compliance': [
    'documentCompliancePct',
    'documentComplianceCounts',
    'documentComplianceTrend',
  ],
  'kpi-days-since-recordable': ['daysSinceLastRecordable', 'lastRecordableAt'],
  'kpi-open-cas': ['openCAs', 'overdueCAs'],
  'kpi-overdue-cas': ['overdueCAs'],
  'kpi-incidents-30d': ['incidents30', 'incidentsPrev30'],
  'kpi-expiring-certs': ['expiringCertsCount'],
  'kpi-ppe-open-issues': ['ppeOpenIssues'],
  'kpi-ppe-overdue': ['ppeInspectionsOverdue'],
  'kpi-people-active': ['peopleCount'],
  'op-monitored-sessions-active': ['monitoredSessionsActive'],
  'op-submissions-today': ['submissionsToday'],
  'op-inspections-mtd': ['inspectionsThisMonth'],
  'equipment-vehicle-log-status': ['vehicleLogStatus'],
  'list-recent-incidents': ['recentIncidents'],
  'list-due-cas': ['dueCAs'],
  'list-overdue-cas': ['topOverdueCAs'],
  'list-expiring-training': ['expiringTraining30d'],
  'chart-severity-pyramid': ['severityDistribution'],
  'chart-capa-aging': ['openCABuckets'],
  'chart-top-sites': ['topSitesByIncidents'],
  'personal-my-ppe': ['myPpe', 'myPersonId', 'canInspectOtherPpe'],
  'personal-my-equipment': ['myEquipment', 'canCheckEquipmentInOut'],
  'ai-briefs': ['latestBriefs'],
  'personal-my-compliance': ['myCompliance'],
  'personal-in-progress': ['inProgressEntries'],
  'personal-inbox': ['myInbox'],
}

export type WidgetData = Partial<DashboardMetrics>

export function widgetData(widgetId: string, metrics: DashboardMetrics): WidgetData {
  return Object.fromEntries((WIDGET_FIELDS[widgetId] ?? []).map((key) => [key, metrics[key]]))
}
