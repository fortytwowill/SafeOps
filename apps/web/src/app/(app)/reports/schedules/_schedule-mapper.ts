import type { reportSchedules } from '@beaconhs/db/schema'
import type { ReportSchedule } from '@beaconhs/reports'

/** Someone who only reads the list sees how many people get a report, not who or what it says. */
export function toSchedule(
  row: typeof reportSchedules.$inferSelect,
  canManage: boolean,
): ReportSchedule {
  return {
    schemaVersion: 1,
    id: row.id,
    definitionId: row.definitionId,
    name: row.name,
    active: row.active,
    cadence: row.cadence,
    timezone: row.timezone,
    hour: row.hour,
    minute: row.minute,
    dayOfWeek: row.dayOfWeek,
    dayOfMonth: row.dayOfMonth,
    weekOfMonth: row.weekOfMonth as 1 | 2 | 3 | 4 | 5 | null,
    repeatEvery: row.repeatEvery,
    startsOn: row.startsOn,
    endsOn: row.endsOn,
    recipientUserIds: row.recipientUserIds,
    recipientEmails: canManage
      ? row.recipientEmails
      : row.recipientEmails.map((_, index) => `hidden-${index}`),
    filters: canManage ? row.filters : {},
    emailSubject: canManage ? row.emailSubject : null,
    emailMessage: canManage ? row.emailMessage : null,
    nextRunAt: row.nextRunAt,
    lastRunAt: row.lastRunAt,
  }
}
