// How far an administrator may extend someone's access. Every action that hands
// out a role, a permission or an API key asks here:
//
// - nobody changes their own access;
// - nobody grants a permission they do not have themselves, except a tenant
//   admin, whose role covers the whole tenant.
//
// Taking access away is not limited.

import { and, eq } from 'drizzle-orm'
import type { Database } from '@beaconhs/db'
import { roleAssignments, roles } from '@beaconhs/db/schema'
import { can, type RequestContext } from '@beaconhs/tenant'

export const OWN_ACCESS_ERROR = "You can't change your own access."
export const GRANT_CEILING_ERROR = 'You can only grant permissions that you have yourself.'

async function isTenantAdmin(ctx: RequestContext, tx: Database): Promise<boolean> {
  if (!ctx.membership || ctx.membership.id === 'super-admin') return false
  const held = await tx
    .select({ roleId: roles.id })
    .from(roleAssignments)
    .innerJoin(roles, eq(roles.id, roleAssignments.roleId))
    .where(
      and(
        eq(roleAssignments.tenantUserId, ctx.membership.id),
        eq(roles.key, 'tenant_admin'),
        eq(roles.isBuiltIn, true),
      ),
    )
  // A member who switched to one role acts with that role only.
  return held.some((role) => !ctx.activeRoleId || role.roleId === ctx.activeRoleId)
}

/** Load the caller's limit once; the result answers whether a set of permissions is within it. */
export async function loadGrantCeiling(
  ctx: RequestContext,
  tx: Database,
): Promise<(permissions: readonly string[]) => boolean> {
  if (ctx.isSuperAdmin || (await isTenantAdmin(ctx, tx))) return () => true
  return (permissions) => permissions.every((permission) => can(ctx, permission))
}
