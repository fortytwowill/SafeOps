import 'server-only'

import type { Database } from '@beaconhs/db'
import { loadBeaconReportCatalog } from '@beaconhs/reports/server'
import type { RequestContext } from '@beaconhs/tenant'
import { resolveAnalyticsAccess } from './analytics-access'

/**
 * Reports and Insights share one authorization-aware source inventory.
 * AppKit receives only the already-authorized Beacon catalogue.
 */
export async function loadAuthorizedReportCatalogInTransaction(
  ctx: RequestContext,
  tx: Database,
  opts: { authoring?: boolean } = {},
) {
  const access = await resolveAnalyticsAccess(ctx, tx, opts)
  return loadBeaconReportCatalog(tx, access.entities)
}

export async function loadAuthorizedReportCatalog(
  ctx: RequestContext,
  opts: { authoring?: boolean } = {},
) {
  return ctx.db((tx) => loadAuthorizedReportCatalogInTransaction(ctx, tx, opts))
}
