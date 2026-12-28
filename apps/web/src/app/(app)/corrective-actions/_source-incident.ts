import { and, eq, isNull } from 'drizzle-orm'
import type { Database } from '@beaconhs/db'
import { incidents } from '@beaconhs/db/schema'
import type { RequestContext } from '@beaconhs/tenant'
import { canSeeRecord } from '@beaconhs/tenant/visibility'

/** The live incident a new action may link to, or null when the caller cannot see it. */
export async function findVisibleIncident(tx: Database, ctx: RequestContext, incidentId: string) {
  const [incident] = await tx
    .select({
      reference: incidents.reference,
      title: incidents.title,
      reportedByTenantUserId: incidents.reportedByTenantUserId,
      assignedInvestigatorTenantUserId: incidents.assignedInvestigatorTenantUserId,
      siteOrgUnitId: incidents.siteOrgUnitId,
    })
    .from(incidents)
    .where(and(eq(incidents.id, incidentId), isNull(incidents.deletedAt)))
    .limit(1)
  const visible =
    incident &&
    (await canSeeRecord(ctx, tx, {
      prefix: 'incidents',
      ownerIds: [incident.reportedByTenantUserId, incident.assignedInvestigatorTenantUserId],
      siteId: incident.siteOrgUnitId,
    }))
  return visible ? incident : null
}
