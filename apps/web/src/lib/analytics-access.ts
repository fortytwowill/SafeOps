import 'server-only'

import { asc, isNull } from 'drizzle-orm'
import type { Database } from '@beaconhs/db'
import { formTemplates, type BhqlQuery } from '@beaconhs/db/schema'
import type { AnalyticsEntity, BhqlResult } from '@beaconhs/analytics'
import {
  addTrustedSystemAppResponsesEntity,
  discoverEntitiesWithScopedApps,
  discoverEntityMap,
  readableAnalyticsEntities,
  runBhql,
} from '@beaconhs/analytics/server'
import { can, type RequestContext } from '@beaconhs/tenant'
import { getEffectiveRoleKeys } from './effective-roles'
import {
  accessibleAnalyticsTemplates,
  analyticsAccessScopeKey,
  authorableEntities,
  removeRawBuilderEntities,
} from './analytics-access-policy'

type AnalyticsAccess = {
  entities: AnalyticsEntity[]
  entityMap: Record<string, AnalyticsEntity>
  scopeKey: string
}

/** Resolve the canonical fail-closed catalog inside the caller's tenant tx. Pass
 * `authoring` wherever the caller writes the query instead of opening a stored one. */
export async function resolveAnalyticsAccess(
  ctx: RequestContext,
  tx: Database,
  opts: { authoring?: boolean } = {},
): Promise<AnalyticsAccess> {
  const [templates, roleKeys] = await Promise.all([
    tx
      .select({
        id: formTemplates.id,
        name: formTemplates.name,
        status: formTemplates.status,
        allowedRoles: formTemplates.allowedRoles,
        deletedAt: formTemplates.deletedAt,
      })
      .from(formTemplates)
      .where(isNull(formTemplates.deletedAt))
      .orderBy(asc(formTemplates.name)),
    getEffectiveRoleKeys(ctx, tx),
  ])
  const accessible = accessibleAnalyticsTemplates(ctx, templates, roleKeys)
  const catalog = removeRawBuilderEntities(
    readableAnalyticsEntities(
      await discoverEntitiesWithScopedApps(
        tx,
        accessible.map(({ id, name }) => ({ id, name })),
      ),
      (permission) => can(ctx, permission),
    ),
  )
  const entities = opts.authoring ? authorableEntities(ctx, catalog) : catalog
  return {
    entities,
    entityMap: Object.fromEntries(entities.map((entity) => [entity.key, entity])),
    scopeKey: analyticsAccessScopeKey({
      activeRoleId: ctx.activeRoleId,
      effectiveRoleKeys: roleKeys,
      templateIds: accessible.map((template) => template.id),
      entities,
    }),
  }
}

/**
 * Sources for a code-owned card. Its query is fixed and shows organisation-wide
 * figures to everyone with Insights, so the reader's own sources do not apply.
 */
export function systemCardEntityMap(): Record<string, AnalyticsEntity> {
  return addTrustedSystemAppResponsesEntity(discoverEntityMap())
}

export async function runAuthorizedBhql(
  ctx: RequestContext,
  query: BhqlQuery | unknown,
  opts: { maxRows?: number; trustedSystemCard?: boolean; authoring?: boolean } = {},
): Promise<BhqlResult> {
  return ctx.db(async (tx) => {
    const entityMap = opts.trustedSystemCard
      ? systemCardEntityMap()
      : (await resolveAnalyticsAccess(ctx, tx, { authoring: opts.authoring })).entityMap
    return runBhql(tx, query, { maxRows: opts.maxRows, entityMap })
  })
}
