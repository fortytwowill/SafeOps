import { can, type RequestContext } from '@beaconhs/tenant'
import { canManageModule } from '@/lib/module-admin/guard'
import { canDeleteOwnRecord } from '@/lib/own-record-policy'

/** Delete one incident: incident managers any visible one, reporters their own. A closed one must be reopened first. */
export function canDeleteIncident(
  ctx: RequestContext,
  incident: { locked: boolean; reportedByTenantUserId: string | null },
): boolean {
  return (
    !incident.locked &&
    (canManageModule(ctx, 'incidents') ||
      canDeleteOwnRecord(ctx, 'incidents.delete.own', incident.reportedByTenantUserId))
  )
}

/** Whether the caller may delete at least their own incidents (pre-check before loading one). */
export function canDeleteSomeIncidents(ctx: RequestContext): boolean {
  return canManageModule(ctx, 'incidents') || can(ctx, 'incidents.delete.own')
}
