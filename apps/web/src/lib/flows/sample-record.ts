import 'server-only'

// Find a real record to populate a template PREVIEW with live data (instead of
// [token] placeholders). Picks the most recently created record of the subject;
// the caller then runs the subject's FlowSubjectAdapter.loadValues() on it.

import { and, desc, eq, isNull, type SQL } from 'drizzle-orm'
import type { PgColumn, PgTable } from 'drizzle-orm/pg-core'
import {
  correctiveActions,
  documentManagementReviews,
  equipmentInspectionRecords,
  equipmentItems,
  equipmentWorkOrders,
  formResponses,
  hazidAssessments,
  incidents,
  inspectionRecords,
  journalEntries,
  trainingAssessments,
  truckLogEntries,
} from '@beaconhs/db/schema'
import { can, type RequestContext } from '@beaconhs/tenant'
import { canAccessTemplateById } from '@/app/(app)/apps/_lib/access'

type SampleTable = PgTable & { id: PgColumn; tenantId: PgColumn; createdAt: PgColumn }
/** `readAll` lets a member read every record of the module, whoever owns it. */
type SampleSource = { table: SampleTable; readAll: string; liveWhere?: SQL }

async function latestId(ctx: RequestContext, source: SampleSource): Promise<string | null> {
  const rows = await ctx.db((tx) =>
    tx
      .select({ id: source.table.id })
      .from(source.table)
      .where(and(eq(source.table.tenantId, ctx.tenantId), source.liveWhere))
      .orderBy(desc(source.table.createdAt))
      .limit(1),
  )
  return (rows[0]?.id as string | undefined) ?? null
}

// moduleKey → the table whose latest row is a representative preview record.
const MODULE_SAMPLE_TABLE: Record<string, SampleSource> = {
  journals: {
    readAll: 'journals.read.all',
    table: journalEntries,
    liveWhere: isNull(journalEntries.deletedAt),
  },
  hazid: {
    readAll: 'hazid.read.all',
    table: hazidAssessments,
    liveWhere: isNull(hazidAssessments.deletedAt),
  },
  incidents: {
    readAll: 'incidents.read.all',
    table: incidents,
    liveWhere: isNull(incidents.deletedAt),
  },
  'corrective-actions': {
    readAll: 'ca.read.all',
    table: correctiveActions,
    liveWhere: isNull(correctiveActions.deletedAt),
  },
  inspections: {
    readAll: 'inspections.read.all',
    table: inspectionRecords,
    liveWhere: isNull(inspectionRecords.deletedAt),
  },
  training: {
    readAll: 'training.read.all',
    table: trainingAssessments,
    liveWhere: isNull(trainingAssessments.deletedAt),
  },
  equipment: { readAll: 'equipment.read.all', table: equipmentWorkOrders },
  'equipment-assets': {
    readAll: 'equipment.read.all',
    table: equipmentItems,
    liveWhere: isNull(equipmentItems.deletedAt),
  },
  'equipment-inspections': {
    readAll: 'equipment.read.all',
    table: equipmentInspectionRecords,
    liveWhere: isNull(equipmentInspectionRecords.deletedAt),
  },
  'vehicle-log': { readAll: 'equipment.manage', table: truckLogEntries },
  documents: {
    readAll: 'documents.manage',
    table: documentManagementReviews,
    liveWhere: isNull(documentManagementReviews.deletedAt),
  },
}

/**
 * The most recent record id for a subject, or null if the tenant has none. Also
 * null when the caller may not read every record of the subject: the sample is
 * whichever record is newest, not one the caller chose or owns.
 */
export async function findSampleSubjectId(
  ctx: RequestContext,
  subjectType: string | null,
  subjectKey: string | null,
): Promise<string | null> {
  if (!subjectType || !subjectKey) return null
  if (subjectType === 'module') {
    const table = MODULE_SAMPLE_TABLE[subjectKey]
    return table && can(ctx, table.readAll) ? latestId(ctx, table) : null
  }
  if (subjectType === 'form_template') {
    if (!can(ctx, 'forms.response.read.all')) return null
    if (!(await canAccessTemplateById(ctx, subjectKey, 'browse-records'))) return null
    const rows = await ctx.db((tx) =>
      tx
        .select({ id: formResponses.id })
        .from(formResponses)
        .where(
          and(
            eq(formResponses.tenantId, ctx.tenantId),
            eq(formResponses.templateId, subjectKey),
            isNull(formResponses.deletedAt),
          ),
        )
        .orderBy(desc(formResponses.createdAt))
        .limit(1),
    )
    return rows[0]?.id ?? null
  }
  return null
}
