import { and, eq, inArray } from 'drizzle-orm'
import type { Database } from '@beaconhs/db'
import { tenants, tenantUsers } from '@beaconhs/db/schema'
import { resolveLocale, type AppLocale } from '@beaconhs/i18n'

async function localePolicy(tx: Database, tenantId: string) {
  const [tenant] = await tx
    .select({
      defaultLanguage: tenants.defaultLanguage,
      enabledLanguages: tenants.enabledLanguages,
    })
    .from(tenants)
    .where(eq(tenants.id, tenantId))
    .limit(1)
  return {
    defaultLocale: tenant?.defaultLanguage,
    enabledLocales: tenant?.enabledLanguages ?? [],
  }
}

/** The tenant's default language, for one message that goes to many people. */
export async function tenantDefaultLocale(tx: Database, tenantId: string): Promise<AppLocale> {
  return resolveLocale(await localePolicy(tx, tenantId))
}

/**
 * The language each person reads in this tenant: their membership override when the tenant has it
 * enabled, else the tenant default. A user id with no membership row gets the tenant default.
 */
export async function recipientLocales(
  tx: Database,
  tenantId: string,
  userIds: readonly string[],
): Promise<Map<string, AppLocale>> {
  const policy = await localePolicy(tx, tenantId)
  const overrides = userIds.length
    ? await tx
        .select({ userId: tenantUsers.userId, localeOverride: tenantUsers.localeOverride })
        .from(tenantUsers)
        .where(and(eq(tenantUsers.tenantId, tenantId), inArray(tenantUsers.userId, [...userIds])))
    : []
  const byUser = new Map(overrides.map((row) => [row.userId, row.localeOverride]))
  return new Map(
    userIds.map((userId) => [userId, resolveLocale({ ...policy, userLocale: byUser.get(userId) })]),
  )
}
