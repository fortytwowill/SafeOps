import { redirect } from 'next/navigation'
import { can, type RequestContext } from '@beaconhs/tenant'
import { canReadBriefs } from '@/lib/briefs/access'

/** Open saved reports: people who may read them, and those who build them. */
export function canOpenReports(ctx: RequestContext): boolean {
  return can(ctx, 'reports.read') || can(ctx, 'reports.builder')
}

/** The /reports area also holds schedules and briefs; send people without report access there. */
export function requireReportList(ctx: RequestContext): void {
  if (canOpenReports(ctx)) return
  redirect(canReadBriefs(ctx) ? '/reports/briefs' : '/reports/schedules')
}
