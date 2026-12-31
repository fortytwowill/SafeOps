'use server'

// People groups are the one reusable audience system across the People module,
// notification rules, Flows, and on-demand email.

import { and, asc, eq, isNull } from 'drizzle-orm'
import { personGroups } from '@beaconhs/db/schema'
import { resolveGroupEmails } from '@beaconhs/events'
import { can, type RequestContext } from '@beaconhs/tenant'
import { requireRequestContext } from '@/lib/auth'
import { isUuid } from '@/lib/list-params'
import { canUpdateSomeRecords } from '@/lib/own-record-policy'

/** Only someone who may email a record from the shared send dialog needs these addresses. */
function canEmailRecords(ctx: RequestContext): boolean {
  return (
    can(ctx, 'documents.manage') ||
    can(ctx, 'inspections.update') ||
    can(ctx, 'equipment.read.all') ||
    canUpdateSomeRecords(ctx, 'hazid')
  )
}

export async function listPersonGroups(): Promise<{ value: string; label: string }[]> {
  const ctx = await requireRequestContext()
  if (!canEmailRecords(ctx)) return []
  const rows = await ctx.db((tx) =>
    tx
      .select({ id: personGroups.id, name: personGroups.name })
      .from(personGroups)
      .where(and(eq(personGroups.tenantId, ctx.tenantId), isNull(personGroups.deletedAt)))
      .orderBy(asc(personGroups.name)),
  )
  return rows.map((row) => ({ value: row.id, label: row.name }))
}

export async function resolvePersonGroupEmails(groupId: string): Promise<string[]> {
  const ctx = await requireRequestContext()
  // Unauthorized and unknown groups fail alike: neither may look like an empty group.
  if (!canEmailRecords(ctx) || !isUuid(groupId)) throw new Error('Person group not found')
  return ctx.db(async (tx) => {
    const [group] = await tx
      .select({ id: personGroups.id })
      .from(personGroups)
      .where(
        and(
          eq(personGroups.tenantId, ctx.tenantId),
          eq(personGroups.id, groupId),
          isNull(personGroups.deletedAt),
        ),
      )
      .limit(1)
    if (!group) throw new Error('Person group not found')
    return resolveGroupEmails(tx, ctx.tenantId, [groupId])
  })
}
