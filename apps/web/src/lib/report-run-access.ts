import 'server-only'

import { eq, inArray, or, sql, type SQL } from 'drizzle-orm'
import type { Database } from '@beaconhs/db'
import { reportRuns } from '@beaconhs/db/schema'
import { can, type RequestContext } from '@beaconhs/tenant'
import { loadAuthorizedReportCatalogInTransaction } from './report-catalog'

/**
 * Predicate over `report_runs`; `undefined` means no extra filter. A run holds
 * what its run-as member could read, so a report reader sees it only when they
 * could run the same report, received it, or are that member.
 */
export async function reportRunVisibleWhere(
  ctx: RequestContext,
  tx: Database,
): Promise<SQL | undefined> {
  if (ctx.isSuperAdmin) return undefined
  if (!can(ctx, 'reports.read')) return sql`false`
  const catalog = await loadAuthorizedReportCatalogInTransaction(ctx, tx)
  const snapshot = reportRuns.requestSnapshot
  return or(
    inArray(
      sql`${snapshot} #>> '{definition,query,entity}'`,
      catalog.entities.map((entity) => entity.key),
    ),
    sql`jsonb_exists(${snapshot} -> 'recipientUserIds', ${ctx.userId})`,
    ctx.membership ? eq(sql`${snapshot} ->> 'runAsTenantUserId'`, ctx.membership.id) : undefined,
  )
}
