import { asc, eq } from 'drizzle-orm'
import type { Database } from '@beaconhs/db'
import { roles } from '@beaconhs/db/schema'
import type { RequestContext } from '@beaconhs/tenant'
import { getEffectiveRoleKeys } from '@/lib/effective-roles'
import { canPublishInsights } from './_access'

export function canSeePublishedInsight(
  ctx: RequestContext,
  allowedRoles: string[] | null,
  roleKeys: Set<string>,
) {
  if (!allowedRoles || allowedRoles.length === 0) return true
  if (ctx.isSuperAdmin || canPublishInsights(ctx)) return true
  return allowedRoles.some((role) => roleKeys.has(role))
}

/** Whether a list or a query of this person may use the card: their own, or shared with them. */
export function canUseInsight(
  ctx: RequestContext,
  card: { createdBy: string | null; status: string; allowedRoles: string[] | null },
  roleKeys: Set<string>,
) {
  return (
    card.createdBy === ctx.userId ||
    (card.status === 'published' && canSeePublishedInsight(ctx, card.allowedRoles, roleKeys))
  )
}

export async function getInsightRoleKeys(ctx: RequestContext, tx?: Database) {
  return getEffectiveRoleKeys(ctx, tx)
}

type InsightRoleOption = { key: string; name: string }

/** Tenant roles offered as publish-restriction targets (allowedRoles). */
export async function loadInsightRoleOptions(ctx: RequestContext): Promise<InsightRoleOption[]> {
  return ctx.db((tx) =>
    tx
      .select({ key: roles.key, name: roles.name })
      .from(roles)
      .where(eq(roles.tenantId, ctx.tenantId))
      .orderBy(asc(roles.name)),
  )
}
