import { randomUUID } from 'node:crypto'
import { incidents } from '@beaconhs/db/schema'
import { moduleFlowCommand, recordDomainEvent } from '@beaconhs/events'
import { incidentStatusChangedEvent } from '@beaconhs/integrations'
import type { RequestContext } from '@beaconhs/tenant'

/** Notification, webhooks and Flows that follow any incident status change. */
export async function recordIncidentStatusChanged(
  tx: Parameters<Parameters<RequestContext['db']>[0]>[0],
  ctx: RequestContext,
  id: string,
  row: Pick<typeof incidents.$inferSelect, 'status' | 'reference' | 'title' | 'type' | 'severity'>,
  status: (typeof incidents.$inferSelect)['status'],
): Promise<void> {
  await recordDomainEvent(tx, {
    tenantId: ctx.tenantId,
    eventType: 'incident.status_changed',
    subjectId: id,
    dedupKey: `incident.status_changed:${id}:${randomUUID()}`,
    payload: {
      notification: {
        kind: 'incident_status_changed',
        incidentId: id,
        fromStatus: row.status,
        toStatus: status,
      },
      integration: incidentStatusChangedEvent(ctx.tenantId, {
        id,
        reference: row.reference,
        title: row.title,
        type: row.type,
        severity: row.severity,
        fromStatus: row.status,
        toStatus: status,
      }),
      web: moduleFlowCommand(ctx, {
        subjectId: id,
        moduleKey: 'incidents',
        event: 'status_change',
        toStatus: status,
      }),
    },
  })
}
