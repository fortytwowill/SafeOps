import { eq, or, sql, type SQL } from 'drizzle-orm'
import { briefRunDeliveries, briefRuns, users } from '@beaconhs/db/schema'
import type { RequestContext } from '@beaconhs/tenant'
import { BRIEF_SOURCES } from './sources'

/**
 * Predicate over `brief_runs`; `undefined` means no extra filter. A run holds
 * records its run-as member could read, so a brief reader sees it only when they
 * can read every source of it company-wide, received it, or are that member (or
 * the API key that asked for it).
 */
export function briefRunVisibleWhere(ctx: RequestContext): SQL | undefined {
  if (ctx.isSuperAdmin) return undefined
  const readable = JSON.stringify(
    BRIEF_SOURCES.filter((source) => source.canReadAll(ctx)).map((source) => source.key),
  )
  return or(
    sql`not exists (
      select 1 from jsonb_array_elements(${briefRuns.specSnapshot} -> 'sources') as source
      where not jsonb_exists(${readable}::jsonb, source ->> 'key')
    )`,
    ctx.apiKey ? eq(briefRuns.requestedByApiKeyId, ctx.apiKey.id) : undefined,
    ...(ctx.membership
      ? [
          eq(briefRuns.runAsTenantUserId, ctx.membership.id),
          sql`jsonb_exists(${briefRuns.delivery} -> 'userIds', ${ctx.userId})`,
          // People reached through a group are listed only by delivery address.
          sql`exists (
            select 1 from ${briefRunDeliveries} join ${users}
              on lower(${users.email}) = lower(${briefRunDeliveries.recipientEmail})
            where ${briefRunDeliveries.runId} = ${briefRuns.id} and ${users.id} = ${ctx.userId}
          )`,
        ]
      : []),
  )
}
