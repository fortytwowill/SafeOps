import type { Database } from '@beaconhs/db'
import { correctiveActions } from '@beaconhs/db/schema'
import type { RequestContext } from '@beaconhs/tenant'
import { moduleScopeWhere } from '@beaconhs/tenant/visibility'
import { and, isNull } from 'drizzle-orm'

/** The live corrective actions the caller may read, as the register lists them. */
export async function readableCorrectiveActions(ctx: RequestContext, tx: Database) {
  const scope = await moduleScopeWhere(ctx, tx, {
    prefix: 'ca',
    ownerCols: [correctiveActions.ownerTenantUserId],
    siteCol: correctiveActions.siteOrgUnitId,
  })
  return and(isNull(correctiveActions.deletedAt), scope)
}
