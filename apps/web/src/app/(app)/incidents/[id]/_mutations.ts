// Incident writes that must be scoped and audited in one transaction. The page
// actions authorize the incident first; these enforce that the row belongs to it.

import { randomUUID } from 'node:crypto'
import { and, eq } from 'drizzle-orm'
import {
  incidentContributingFactors,
  incidentEvents,
  incidentLostTimeEvents,
  incidentPeople,
  incidentPreventativeSteps,
  incidentRootCauseWhys,
  incidents,
} from '@beaconhs/db/schema'
import { moduleFlowCommand, recordDomainEvent } from '@beaconhs/events'
import { incidentStatusChangedEvent } from '@beaconhs/integrations'
import type { RequestContext } from '@beaconhs/tenant'
import { recordAuditInTransaction } from '@/lib/audit'

type ChildTable =
  | typeof incidentContributingFactors
  | typeof incidentEvents
  | typeof incidentLostTimeEvents
  | typeof incidentPeople
  | typeof incidentPreventativeSteps
  | typeof incidentRootCauseWhys

type ChildKey = { id: string; incidentId: string }

type ChildAudit<T extends ChildTable> = (before: T['$inferSelect']) => {
  summary: string
  before?: Record<string, unknown>
  after?: Record<string, unknown>
}

// The row id comes from the client; `incidentId` is the incident that was authorized.
const ownRow = (table: ChildTable, key: ChildKey) =>
  and(eq(table.id, key.id), eq(table.incidentId, key.incidentId))

/** False when the row is not on this incident; nothing is written then. */
export async function updateIncidentChild<T extends ChildTable>(
  ctx: RequestContext,
  table: T,
  key: ChildKey,
  values: Partial<T['$inferInsert']>,
  audit: ChildAudit<T>,
): Promise<boolean> {
  return ctx.db(async (tx) => {
    const [before] = await tx
      .select()
      .from(table as ChildTable)
      .where(ownRow(table, key))
      .limit(1)
      .for('update')
    if (!before) return false
    await tx
      .update(table as ChildTable)
      .set(values)
      .where(ownRow(table, key))
    await recordAuditInTransaction(tx, ctx, {
      entityType: 'incident',
      entityId: key.incidentId,
      action: 'update',
      ...audit(before as T['$inferSelect']),
    })
    return true
  })
}

/** False when the row is not on this incident; nothing is written then. */
export async function deleteIncidentChild<T extends ChildTable>(
  ctx: RequestContext,
  table: T,
  key: ChildKey,
  audit: ChildAudit<T>,
): Promise<boolean> {
  return ctx.db(async (tx) => {
    const [before] = await tx
      .delete(table as ChildTable)
      .where(ownRow(table, key))
      .returning()
    if (!before) return false
    await recordAuditInTransaction(tx, ctx, {
      entityType: 'incident',
      entityId: key.incidentId,
      action: 'update',
      ...audit(before as T['$inferSelect']),
    })
    return true
  })
}

/** False when the incident is missing or already has this status. */
export async function changeIncidentStatus(
  ctx: RequestContext,
  id: string,
  status: (typeof incidents.$inferSelect)['status'],
): Promise<boolean> {
  const closing = status === 'closed'
  const eventKey = randomUUID()
  return ctx.db(async (tx) => {
    const [row] = await tx
      .select({
        status: incidents.status,
        reference: incidents.reference,
        title: incidents.title,
        type: incidents.type,
        severity: incidents.severity,
      })
      .from(incidents)
      .where(eq(incidents.id, id))
      .limit(1)
      .for('update')
    if (!row || row.status === status) return false
    await tx
      .update(incidents)
      .set({
        status,
        closedAt: closing ? new Date() : null,
        inProgress: !closing,
        locked: closing,
      })
      .where(eq(incidents.id, id))
    await recordDomainEvent(tx, {
      tenantId: ctx.tenantId,
      eventType: 'incident.status_changed',
      subjectId: id,
      dedupKey: `incident.status_changed:${id}:${eventKey}`,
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
    await recordAuditInTransaction(tx, ctx, {
      entityType: 'incident',
      entityId: id,
      action: 'update',
      summary: `Status changed to "${status.replace(/_/g, ' ')}"`,
      after: { status },
    })
    return true
  })
}
