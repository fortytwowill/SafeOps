import type { Database } from '@beaconhs/db'
import { equipmentItems } from '@beaconhs/db/schema'
import type { RequestContext } from '@beaconhs/tenant'
import { moduleScopeWhere } from '@beaconhs/tenant/visibility'

/** The equipment the caller may see. Every write by equipment.manage stays inside it. */
export function equipmentScopeWhere(ctx: RequestContext, tx: Database) {
  return moduleScopeWhere(ctx, tx, {
    prefix: 'equipment',
    siteCol: equipmentItems.currentSiteOrgUnitId,
    personCol: equipmentItems.currentHolderPersonId,
  })
}
