// Who sees which PPE. Every list, detail page, total, picker and printed record
// asks here, so they can never disagree.
//
// People who run the register (read, manage, issue, return or inspect PPE) see
// all of it. Everyone else sees only the PPE they hold.

import { eq, inArray, or, sql, type SQL } from 'drizzle-orm'
import { ppeInspections, ppeItems } from '@beaconhs/db/schema'
import { can, type RequestContext } from '@beaconhs/tenant'

const REGISTER_PERMISSIONS = [
  'ppe.read.all',
  'ppe.manage',
  'ppe.issue',
  'ppe.return',
  'ppe.inspect',
] as const

export function canSeeAllPpe(ctx: RequestContext): boolean {
  return ctx.isSuperAdmin || REGISTER_PERMISSIONS.some((permission) => can(ctx, permission))
}

/** Whether the PPE issued to one person may be shown, for example on their profile. */
export function canSeePersonPpe(ctx: RequestContext, personId: string): boolean {
  return canSeeAllPpe(ctx) || (ctx.personId !== null && ctx.personId === personId)
}

/** Predicate over `ppe_items`; `undefined` means no extra filter. */
export function ppeItemScopeWhere(ctx: RequestContext): SQL | undefined {
  if (canSeeAllPpe(ctx)) return undefined
  return ctx.personId ? eq(ppeItems.currentHolderPersonId, ctx.personId) : sql`false`
}

/** Predicate over `ppe_inspections`: checks of visible PPE and checks the caller recorded. */
export function ppeInspectionScopeWhere(ctx: RequestContext): SQL | undefined {
  const itemScope = ppeItemScopeWhere(ctx)
  if (!itemScope) return undefined
  const ofVisibleItem = inArray(
    ppeInspections.itemId,
    sql`(select ${ppeItems.id} from ${ppeItems} where ${itemScope})`,
  )
  return ctx.membership
    ? or(ofVisibleItem, eq(ppeInspections.inspectedByTenantUserId, ctx.membership.id))
    : ofVisibleItem
}
