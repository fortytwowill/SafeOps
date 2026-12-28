// How far an administrator may extend someone's access. Every action that hands
// out a role, a permission or an API key asks here:
//
// - nobody changes their own access;
// - nobody grants a permission or a data scope they do not have themselves,
//   except a tenant admin, whose role covers the whole tenant.
//
// Taking access away is not limited.

import { and, eq } from 'drizzle-orm'
import type { Database } from '@beaconhs/db'
import { roleAssignments, roles, type RoleScope } from '@beaconhs/db/schema'
import { can, type RequestContext } from '@beaconhs/tenant'

export const OWN_ACCESS_ERROR = "You can't change your own access."
export const GRANT_CEILING_ERROR =
  'You can only grant permissions and access scopes that you have yourself.'

export type GrantActor = Pick<
  RequestContext,
  'isSuperAdmin' | 'membership' | 'permissions' | 'scopes' | 'activeRoleId'
>

async function isTenantAdmin(ctx: GrantActor, tx: Database): Promise<boolean> {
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

/** Is every record this scope reaches also reached by one of the held scopes? */
function scopeCovered(held: readonly RoleScope[], scope: RoleScope): boolean {
  if (scope.type === 'self' || held.some((own) => own.type === 'tenant')) return true
  const within = (ids: readonly string[], idsOf: (own: RoleScope) => readonly string[]) => {
    const own = new Set(held.flatMap(idsOf))
    return ids.every((id) => own.has(id))
  }
  switch (scope.type) {
    case 'sites':
      return within(scope.siteIds, (own) => (own.type === 'sites' ? own.siteIds : []))
    case 'crews':
      return within(scope.crewIds, (own) => (own.type === 'crews' ? own.crewIds : []))
    case 'people':
      return within(scope.personIds, (own) => (own.type === 'people' ? own.personIds : []))
    case 'team':
      return (
        within(scope.departmentIds, (own) => (own.type === 'team' ? own.departmentIds : [])) &&
        within(scope.groupIds, (own) => (own.type === 'team' ? own.groupIds : []))
      )
    default:
      return false
  }
}

/**
 * Load the caller's limit once; the result answers whether a set of permissions
 * and data scopes is within it. Pass the scopes whenever the grant carries any.
 */
export async function loadGrantCeiling(
  ctx: GrantActor,
  tx: Database,
): Promise<(permissions: Iterable<string>, scopes?: readonly RoleScope[]) => boolean> {
  if (ctx.isSuperAdmin || (await isTenantAdmin(ctx, tx))) return () => true
  return (permissions, scopes = []) =>
    [...permissions].every((permission) => can(ctx, permission)) &&
    scopes.every((scope) => scopeCovered(ctx.scopes, scope))
}
