import 'server-only'

import { eq, or, sql, type SQL } from 'drizzle-orm'
import type { Database } from '@beaconhs/db'
import {
  reportRuns,
  type ReportRuleGroup,
  type ReportRunRequestSnapshot,
} from '@beaconhs/db/schema'
import { normalizeReportRuntimeFilters } from '@beaconhs/reports/server'
import type { ReportEntityCatalog } from '@beaconhs/reports/entities'
import { can, type RequestContext } from '@beaconhs/tenant'
import { loadAuthorizedReportCatalogInTransaction } from './report-catalog'

function ruleFields(group: ReportRuleGroup): string[] {
  return group.rules.flatMap((rule) => ('rules' in rule ? ruleFields(rule) : [rule.field]))
}

/**
 * Whether the caller's catalogue has the run's source and every column it uses.
 * Compiling the query would not tell: the compiler leaves unknown columns out.
 */
function couldRun(
  { definition: { query }, filters }: ReportRunRequestSnapshot,
  catalog: ReportEntityCatalog,
): boolean {
  const entity = catalog.entities.find((source) => source.key === query.entity)
  if (!entity) return false
  const readable = new Set(entity.columns.map((column) => column.key))
  const runtimeFilters = normalizeReportRuntimeFilters(filters)
  return [
    ...query.columns,
    ...(query.breakouts ?? []).map((breakout) => breakout.column),
    ...(query.measures ?? []).flatMap((measure) => measure.column ?? []),
    ...[query.sort, ...(query.sorts ?? [])].flatMap((sort) => sort?.column ?? []),
    ...(query.groupBy ? [query.groupBy] : []),
    ...(query.filters ? ruleFields(query.filters) : []),
    ...(runtimeFilters ? ruleFields(runtimeFilters) : []),
  ].every((column) => readable.has(column))
}

/**
 * Predicate over the stored run `match` selects; `undefined` means no extra
 * filter. A run holds what its run-as member could read, so a report reader sees
 * it only when they could run the same report, received it, or are that member.
 */
export async function reportRunVisibleWhere(
  ctx: RequestContext,
  tx: Database,
  match: SQL,
): Promise<SQL | undefined> {
  if (ctx.isSuperAdmin) return undefined
  if (!can(ctx, 'reports.read')) return sql`false`
  const [run] = await tx
    .select({ snapshot: reportRuns.requestSnapshot })
    .from(reportRuns)
    .where(match)
    .limit(1)
  if (!run) return sql`false`
  const catalog = await loadAuthorizedReportCatalogInTransaction(ctx, tx)
  if (couldRun(run.snapshot, catalog)) return undefined
  const snapshot = reportRuns.requestSnapshot
  return or(
    sql`jsonb_exists(${snapshot} -> 'recipientUserIds', ${ctx.userId})`,
    ctx.membership ? eq(sql`${snapshot} ->> 'runAsTenantUserId'`, ctx.membership.id) : undefined,
  )
}
