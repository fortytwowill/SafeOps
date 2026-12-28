import { sql } from 'drizzle-orm'
import type { drizzle } from 'drizzle-orm/postgres-js'
import { BUILTIN_ROLES, PERMISSION_CATALOGUE } from './schema'

type RoleDatabase = Pick<ReturnType<typeof drizzle>, 'execute' | 'transaction'>

/**
 * Bring every tenant's stored roles in line with the permission catalogue.
 * Built-in roles gain any permission their definition has gained, except those an
 * administrator removed (`roles.removed_permissions`); custom roles
 * only lose keys that no longer exist, because what they may do is the
 * tenant's decision.
 */
export async function convergeRolePermissions(db: RoleDatabase) {
  const fullCatalogueJson = JSON.stringify(PERMISSION_CATALOGUE)

  await db.transaction(async (transaction) => {
    const tx = transaction as unknown as RoleDatabase
    // Clean cutover: remove retired/unknown keys from built-in and custom roles
    // before adding the current built-in baseline. This prevents deleted
    // capabilities from surviving indefinitely as inert authorization data.
    await tx.execute(sql`
      update "roles"
      set "permissions" = (
            select coalesce(jsonb_agg(current_permission."permission" order by current_permission."permission"), '[]'::jsonb)
            from jsonb_array_elements_text("roles"."permissions") as current_permission("permission")
            where ${fullCatalogueJson}::jsonb ? current_permission."permission"
          ),
          "updated_at" = now()
      where exists (
        select 1
        from jsonb_array_elements_text("roles"."permissions") as current_permission("permission")
        where not (${fullCatalogueJson}::jsonb ? current_permission."permission")
      )
    `)

    await tx.execute(sql`
      update "roles"
      set "permissions" = ${fullCatalogueJson}::jsonb,
          "updated_at" = now()
      where "key" = 'tenant_admin'
        and "is_built_in" = true
        and "permissions" <> ${fullCatalogueJson}::jsonb
    `)

    for (const [key, def] of Object.entries(BUILTIN_ROLES)) {
      if (key === 'tenant_admin') continue
      const baselineJson = JSON.stringify(def.permissions)
      await tx.execute(sql`
        update "roles"
        set "permissions" = (
              select coalesce(jsonb_agg("permission" order by "permission"), '[]'::jsonb)
              from (
                select distinct "permission"
                from (
                  select jsonb_array_elements_text("roles"."permissions") as "permission"
                  union
                  select baseline."permission"
                  from jsonb_array_elements_text(${baselineJson}::jsonb) as baseline("permission")
                  where not ("roles"."removed_permissions" ? baseline."permission")
                ) as combined_permissions
              ) as deduped_permissions
            ),
            "updated_at" = now()
        where "key" = ${key}
          and "is_built_in" = true
          and exists (
            select 1
            from jsonb_array_elements_text(${baselineJson}::jsonb) as baseline("permission")
            where not ("roles"."permissions" ? baseline."permission")
              and not ("roles"."removed_permissions" ? baseline."permission")
          )
      `)
    }
  })
}

export type CustomRoleRow = {
  tenant: string
  role: string
  name: string
  members: number
}

/** Custom roles that hold one permission and do not hold another. Reads only. */
export async function listCustomRoles(
  db: Pick<RoleDatabase, 'execute'>,
  { holding, lacking }: { holding: string; lacking: string },
): Promise<CustomRoleRow[]> {
  const rows = await db.execute(sql`
    select t."slug" as tenant, r."key" as role, r."name" as name,
           (select count(*)::integer from "role_assignments" ra
             where ra."tenant_id" = r."tenant_id" and ra."role_id" = r."id") as members
    from "roles" r
    join "tenants" t on t."id" = r."tenant_id"
    where r."is_built_in" = false
      and r."permissions" ? ${holding}
      and not (r."permissions" ? ${lacking})
    order by t."slug", r."key"
  `)
  return rows as unknown as CustomRoleRow[]
}
