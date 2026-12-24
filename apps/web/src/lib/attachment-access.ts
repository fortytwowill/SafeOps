import 'server-only'

// Who may open a stored file. A file attached to a record is as visible as the
// record: this module finds the records that own it and applies the same rules
// as their detail pages.
//
// A file with no owner found here keeps the older rule (signed in to the same
// tenant, holding a server-made link): a new upload that is not attached yet,
// an image in rich text, an answer inside a form response, and files whose
// owner is not a single record (course material, documents, profile photos,
// saved signatures, equipment photos).

import { eq, sql, type AnyColumn, type SQL } from 'drizzle-orm'
import { unionAll } from 'drizzle-orm/pg-core'
import type { Database } from '@beaconhs/db'
import {
  caCompleteSteps,
  caPhotos,
  correctiveActions,
  equipmentInspectionRecordAttachments,
  equipmentInspectionRecordCriteria,
  equipmentInspectionRecords,
  equipmentItems,
  hazidAssessmentPhotos,
  hazidAssessments,
  hazidAssessmentSignatures,
  incidentAttachments,
  incidents,
  inspectionRecordAttachments,
  inspectionRecordCriteria,
  inspectionRecords,
  journalEntries,
  journalEntryPhotos,
  personFiles,
  ppeAnnualRecords,
  ppeInspectionAttachments,
  ppeInspectionCriteria,
  ppeInspections,
  ppeItems,
  trainingRecordFiles,
  trainingRecords,
  trainingSkillAssignmentFiles,
  trainingSkillAssignments,
} from '@beaconhs/db/schema'
import { can, type RequestContext } from '@beaconhs/tenant'
import { journalScopeWhere } from '@beaconhs/tenant/journal-scope'
import { canSeeRecord } from '@beaconhs/tenant/visibility'
import { getAuthorPersonId } from '@/app/(app)/journals/_lib'
import { canAccessPersonPrivateDetails } from '@/app/(app)/people/_lib/person-access'
import { canManageModule } from '@/lib/module-admin/guard'
import { ppeInspectionScopeWhere, ppeItemScopeWhere } from '@/lib/ppe-visibility'

type OwnerKind =
  'incidents' | 'ca' | 'inspections' | 'hazid' | 'equipment' | 'training-record' | 'training-skill'

/** One owning record, reduced to what its visibility rule needs. */
function owner(
  kind: OwnerKind,
  columns: {
    owner?: AnyColumn
    secondOwner?: AnyColumn
    site?: AnyColumn | SQL
    person?: AnyColumn | SQL
  },
) {
  const uuid = (column: AnyColumn | SQL | undefined) =>
    sql<string | null>`${column ?? sql`null`}::uuid`
  return {
    kind: sql<OwnerKind>`${kind}::text`.as('kind'),
    owner: uuid(columns.owner).as('owner_id'),
    secondOwner: uuid(columns.secondOwner).as('second_owner_id'),
    site: uuid(columns.site).as('site_id'),
    person: uuid(columns.person).as('person_id'),
  }
}

function owningRecords(tx: Database, attachmentId: string) {
  const incident = owner('incidents', {
    owner: incidents.reportedByTenantUserId,
    site: incidents.siteOrgUnitId,
  })
  const ca = owner('ca', {
    owner: correctiveActions.ownerTenantUserId,
    site: correctiveActions.siteOrgUnitId,
  })
  const inspection = owner('inspections', {
    owner: inspectionRecords.inspectorTenantUserId,
    secondOwner: inspectionRecords.submittedByTenantUserId,
    site: inspectionRecords.siteOrgUnitId,
  })
  const hazid = owner('hazid', {
    owner: hazidAssessments.reportedByTenantUserId,
    site: hazidAssessments.siteOrgUnitId,
  })
  const equipment = owner('equipment', {
    owner: equipmentInspectionRecords.inspectorTenantUserId,
    secondOwner: equipmentInspectionRecords.submittedByTenantUserId,
    site: sql`coalesce(${equipmentInspectionRecords.siteOrgUnitId}, ${equipmentItems.currentSiteOrgUnitId})`,
    person: sql`coalesce(${equipmentInspectionRecords.inspectorPersonId}, ${equipmentItems.currentHolderPersonId})`,
  })
  const trainingRecord = owner('training-record', { person: trainingRecords.personId })
  const skill = owner('training-skill', { person: trainingSkillAssignments.personId })
  // The `<> '[]'` test lets Postgres use the partial index of answers with photos.
  const hasPhoto = (column: AnyColumn) =>
    sql`${column} <> '[]'::jsonb and ${column} @> ${JSON.stringify([attachmentId])}::jsonb`

  return unionAll(
    tx
      .select(incident)
      .from(incidentAttachments)
      .innerJoin(incidents, eq(incidents.id, incidentAttachments.incidentId))
      .where(eq(incidentAttachments.attachmentId, attachmentId)),
    tx
      .select(ca)
      .from(caPhotos)
      .innerJoin(correctiveActions, eq(correctiveActions.id, caPhotos.caId))
      .where(eq(caPhotos.attachmentId, attachmentId)),
    tx
      .select(ca)
      .from(caCompleteSteps)
      .innerJoin(correctiveActions, eq(correctiveActions.id, caCompleteSteps.caId))
      .where(eq(caCompleteSteps.signatureAttachmentId, attachmentId)),
    tx
      .select(inspection)
      .from(inspectionRecordAttachments)
      .innerJoin(inspectionRecords, eq(inspectionRecords.id, inspectionRecordAttachments.recordId))
      .where(eq(inspectionRecordAttachments.attachmentId, attachmentId)),
    tx
      .select(inspection)
      .from(inspectionRecordCriteria)
      .innerJoin(inspectionRecords, eq(inspectionRecords.id, inspectionRecordCriteria.recordId))
      .where(hasPhoto(inspectionRecordCriteria.photoAttachmentIds)),
    tx
      .select(inspection)
      .from(inspectionRecords)
      .where(eq(inspectionRecords.customerSignatureAttachmentId, attachmentId)),
    tx
      .select(hazid)
      .from(hazidAssessmentPhotos)
      .innerJoin(hazidAssessments, eq(hazidAssessments.id, hazidAssessmentPhotos.assessmentId))
      .where(eq(hazidAssessmentPhotos.attachmentId, attachmentId)),
    tx
      .select(hazid)
      .from(hazidAssessmentSignatures)
      .innerJoin(hazidAssessments, eq(hazidAssessments.id, hazidAssessmentSignatures.assessmentId))
      .where(eq(hazidAssessmentSignatures.signatureAttachmentId, attachmentId)),
    tx
      .select(equipment)
      .from(equipmentInspectionRecordAttachments)
      .innerJoin(
        equipmentInspectionRecords,
        eq(equipmentInspectionRecords.id, equipmentInspectionRecordAttachments.recordId),
      )
      .leftJoin(equipmentItems, eq(equipmentItems.id, equipmentInspectionRecords.equipmentItemId))
      .where(eq(equipmentInspectionRecordAttachments.attachmentId, attachmentId)),
    tx
      .select(equipment)
      .from(equipmentInspectionRecordCriteria)
      .innerJoin(
        equipmentInspectionRecords,
        eq(equipmentInspectionRecords.id, equipmentInspectionRecordCriteria.recordId),
      )
      .leftJoin(equipmentItems, eq(equipmentItems.id, equipmentInspectionRecords.equipmentItemId))
      .where(hasPhoto(equipmentInspectionRecordCriteria.photoAttachmentIds)),
    tx
      .select(trainingRecord)
      .from(trainingRecords)
      .where(eq(trainingRecords.certificateAttachmentId, attachmentId)),
    tx
      .select(trainingRecord)
      .from(trainingRecordFiles)
      .innerJoin(trainingRecords, eq(trainingRecords.id, trainingRecordFiles.recordId))
      .where(eq(trainingRecordFiles.attachmentId, attachmentId)),
    tx
      .select(skill)
      .from(trainingSkillAssignments)
      .where(eq(trainingSkillAssignments.evidenceAttachmentId, attachmentId)),
    tx
      .select(skill)
      .from(trainingSkillAssignmentFiles)
      .innerJoin(
        trainingSkillAssignments,
        eq(trainingSkillAssignments.id, trainingSkillAssignmentFiles.skillAssignmentId),
      )
      .where(eq(trainingSkillAssignmentFiles.attachmentId, attachmentId)),
  )
}

type OwningRecord = Awaited<ReturnType<typeof owningRecords>>[number]

/** The same rule as the record's detail page. */
function canSeeOwningRecord(
  ctx: RequestContext,
  tx: Database,
  record: OwningRecord,
): boolean | Promise<boolean> {
  if (record.kind === 'training-record' || record.kind === 'training-skill') {
    const staff =
      record.kind === 'training-record'
        ? can(ctx, 'training.record.create')
        : canManageModule(ctx, 'training')
    return staff || canSeeRecord(ctx, tx, { prefix: 'training', personId: record.person })
  }
  return canSeeRecord(ctx, tx, {
    prefix: record.kind,
    ownerIds: [record.owner, record.secondOwner],
    siteId: record.site,
    personId: record.person,
  })
}

/** Rows owned through journals and PPE, whose rules are SQL predicates. */
async function scopedOwners(
  ctx: RequestContext,
  tx: Database,
  attachmentId: string,
): Promise<{ visible: boolean }[]> {
  const visible = (scope: SQL | undefined) => ({
    visible: sql<boolean>`coalesce(${scope ?? sql`true`}, false)`,
  })
  const journalAuthor = await getAuthorPersonId(ctx, tx)
  const owners = await Promise.all([
    tx
      .select(visible(journalScopeWhere(ctx, journalAuthor)))
      .from(journalEntryPhotos)
      .innerJoin(journalEntries, eq(journalEntries.id, journalEntryPhotos.entryId))
      .where(eq(journalEntryPhotos.attachmentId, attachmentId)),
    tx
      .select(visible(ppeInspectionScopeWhere(ctx)))
      .from(ppeInspectionAttachments)
      .leftJoin(
        ppeInspectionCriteria,
        eq(ppeInspectionCriteria.id, ppeInspectionAttachments.criterionResultId),
      )
      .innerJoin(
        ppeInspections,
        sql`${ppeInspections.id} = coalesce(${ppeInspectionAttachments.inspectionId}, ${ppeInspectionCriteria.inspectionId})`,
      )
      .where(eq(ppeInspectionAttachments.attachmentId, attachmentId)),
    tx
      .select(visible(ppeItemScopeWhere(ctx)))
      .from(ppeAnnualRecords)
      .innerJoin(ppeItems, eq(ppeItems.id, ppeAnnualRecords.itemId))
      .where(eq(ppeAnnualRecords.certificateAttachmentId, attachmentId)),
  ])
  return owners.flat()
}

/** True when the caller may open the file; `tx` must be the caller's tenant transaction. */
export async function canOpenAttachment(
  ctx: RequestContext,
  tx: Database,
  attachmentId: string,
): Promise<boolean> {
  const [files, records, scoped] = await Promise.all([
    tx
      .select({ personId: personFiles.personId })
      .from(personFiles)
      .where(eq(personFiles.attachmentId, attachmentId)),
    owningRecords(tx, attachmentId),
    scopedOwners(ctx, tx, attachmentId),
  ])
  if (files.length + records.length + scoped.length === 0) return true
  if (files.some((file) => canAccessPersonPrivateDetails(ctx, file.personId))) return true
  if (scoped.some((row) => row.visible)) return true
  for (const record of records) if (await canSeeOwningRecord(ctx, tx, record)) return true
  return false
}
