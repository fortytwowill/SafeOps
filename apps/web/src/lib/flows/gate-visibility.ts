import 'server-only'

import { and, eq, isNull } from 'drizzle-orm'
import type { Database } from '@beaconhs/db'
import {
  correctiveActions,
  formAutomations,
  formResponses,
  type flowGates,
  hazidAssessments,
  incidents,
  inspectionRecords,
  journalEntries,
} from '@beaconhs/db/schema'
import type { RequestContext } from '@beaconhs/tenant'
import { journalScopeWhere } from '@beaconhs/tenant/journal-scope'
import { moduleScopeWhere } from '@beaconhs/tenant/visibility'
import { getAuthorPersonId } from '@/app/(app)/journals/_lib'
import { canManageModule } from '@/lib/module-admin/guard'

/**
 * Whether the caller may see the module record a gate belongs to, by the rule of the
 * record's own page. Only these five pages show approvals; the other modules follow
 * their management permission.
 */
export async function canSeeGateRecord(
  ctx: RequestContext,
  tx: Database,
  subjectKey: string | null,
  recordId: string,
): Promise<boolean> {
  if (subjectKey === 'journals') {
    const scope = journalScopeWhere(ctx, await getAuthorPersonId(ctx, tx))
    const rows = await tx
      .select({ id: journalEntries.id })
      .from(journalEntries)
      .where(and(eq(journalEntries.id, recordId), isNull(journalEntries.deletedAt), scope))
    return rows.length > 0
  }
  const source =
    subjectKey === 'incidents'
      ? { table: incidents, prefix: 'incidents', owners: [incidents.reportedByTenantUserId] }
      : subjectKey === 'corrective-actions'
        ? { table: correctiveActions, prefix: 'ca', owners: [correctiveActions.ownerTenantUserId] }
        : subjectKey === 'inspections'
          ? {
              table: inspectionRecords,
              prefix: 'inspections',
              owners: [
                inspectionRecords.inspectorTenantUserId,
                inspectionRecords.submittedByTenantUserId,
              ],
            }
          : subjectKey === 'hazid'
            ? {
                table: hazidAssessments,
                prefix: 'hazid',
                owners: [hazidAssessments.reportedByTenantUserId],
              }
            : null
  if (!source) return !!subjectKey && canManageModule(ctx, subjectKey)
  const { table, prefix, owners } = source
  const scope = await moduleScopeWhere(ctx, tx, {
    prefix,
    ownerCols: owners,
    siteCol: table.siteOrgUnitId,
  })
  const rows = await tx
    .select({ id: table.id })
    .from(table)
    .where(and(eq(table.id, recordId), isNull(table.deletedAt), scope))
  return rows.length > 0
}

const GATED_MODULE_TABLES = {
  journals: journalEntries,
  incidents,
  'corrective-actions': correctiveActions,
  inspections: inspectionRecords,
  hazid: hazidAssessments,
}

/** Whether a decision still has an effect: the flow is on and its record is not deleted. */
export async function gateIsLive(
  tx: Database,
  gate: Pick<typeof flowGates.$inferSelect, 'flowId' | 'subjectType' | 'subjectKey' | 'subjectId'>,
): Promise<boolean> {
  const [flow] = await tx
    .select({ enabled: formAutomations.enabled })
    .from(formAutomations)
    .where(eq(formAutomations.id, gate.flowId))
  if (!flow?.enabled) return false
  const table =
    gate.subjectType === 'form_template'
      ? formResponses
      : GATED_MODULE_TABLES[gate.subjectKey as keyof typeof GATED_MODULE_TABLES]
  if (!table) return true
  const [record] = await tx
    .select({ id: table.id })
    .from(table)
    .where(and(eq(table.id, gate.subjectId), isNull(table.deletedAt)))
  return !!record
}
