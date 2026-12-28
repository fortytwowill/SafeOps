import 'server-only'

// Who may open a stored file. A file attached to a record is as visible as the
// record: this module finds every record that owns the file and applies the rule
// of that record's own page. One visible owner is enough.
//
// Open to every signed-in member of the tenant who holds the server-made link:
// - profile photos, and attendee signatures of a training class: any member can
//   open the profile or the class;
// - files with no owner found: a new upload that is not attached yet, a file
//   that was taken off its record, and an image or file placed inside rich text
//   (a lesson, a description, a document body), which has no owner row.
//
// Not looked up because nothing in the app writes or shows them:
// `safe_distance_records.attachment_ids`.
//
// Every lookup goes through an index that starts with the tenant and the file.
// Two are JSON lists, which row security keeps out of an index: inspection
// answer photos use a partial index of the answers with photos, and form
// answers use the table `form_response_files`.

import { and, eq, sql, type AnyColumn, type SQL } from 'drizzle-orm'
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
  flowGates,
  hazidAssessmentPhotos,
  hazidAssessments,
  hazidAssessmentSignatures,
  incidentAttachments,
  incidents,
  inspectionRecordAttachments,
  inspectionRecordCriteria,
  inspectionRecords,
  jobTitleTaskAcknowledgments,
  people,
  personFiles,
  trainingRecordFiles,
  trainingRecords,
  trainingSkillAssignmentFiles,
  trainingSkillAssignments,
} from '@beaconhs/db/schema'
import { can, type RequestContext } from '@beaconhs/tenant'
import { canSeeRecord } from '@beaconhs/tenant/visibility'
import { canAccessPersonPrivateDetails } from '@/app/(app)/people/_lib/person-access'
import { canSeeGateRecord } from '@/lib/flows/gate-visibility'
import { hasOpenHazidSigningRequest } from '@/lib/hazid-signing-request'
import { canManageModule } from '@/lib/module-admin/guard'
import { canSeeOwningResponse } from './attachment-form-owners'
import { scopedOwners } from './attachment-scoped-owners'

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
    /** Set when the record's page is gone once it is deleted. */
    deletedAt?: AnyColumn
    /** A hazard assessment whose signing review shows the file. */
    reviewed?: AnyColumn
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
    deleted: sql<boolean>`${columns.deletedAt ?? sql`null`} is not null`.as('deleted'),
    reviewed: uuid(columns.reviewed).as('reviewed_id'),
  }
}

function owningRecords(tx: Database, attachmentId: string) {
  const incident = owner('incidents', {
    owner: incidents.reportedByTenantUserId,
    site: incidents.siteOrgUnitId,
    deletedAt: incidents.deletedAt,
  })
  const ca = owner('ca', {
    owner: correctiveActions.ownerTenantUserId,
    site: correctiveActions.siteOrgUnitId,
    deletedAt: correctiveActions.deletedAt,
  })
  const inspection = owner('inspections', {
    owner: inspectionRecords.inspectorTenantUserId,
    secondOwner: inspectionRecords.submittedByTenantUserId,
    site: inspectionRecords.siteOrgUnitId,
    deletedAt: inspectionRecords.deletedAt,
  })
  const hazidColumns = {
    owner: hazidAssessments.reportedByTenantUserId,
    site: hazidAssessments.siteOrgUnitId,
    deletedAt: hazidAssessments.deletedAt,
  }
  const equipment = owner('equipment', {
    owner: equipmentInspectionRecords.inspectorTenantUserId,
    secondOwner: equipmentInspectionRecords.submittedByTenantUserId,
    site: sql`coalesce(${equipmentInspectionRecords.siteOrgUnitId}, ${equipmentItems.currentSiteOrgUnitId})`,
    person: sql`coalesce(${equipmentInspectionRecords.inspectorPersonId}, ${equipmentItems.currentHolderPersonId})`,
    deletedAt: equipmentInspectionRecords.deletedAt,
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
      .select(owner('hazid', { ...hazidColumns, reviewed: hazidAssessments.id }))
      .from(hazidAssessmentPhotos)
      .innerJoin(hazidAssessments, eq(hazidAssessments.id, hazidAssessmentPhotos.assessmentId))
      .where(eq(hazidAssessmentPhotos.attachmentId, attachmentId)),
    tx
      .select(owner('hazid', hazidColumns))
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

/** The same rule as the record's detail page. A revoked training record keeps its page. */
async function canSeeOwningRecord(
  ctx: RequestContext,
  tx: Database,
  record: OwningRecord,
): Promise<boolean> {
  // Only equipment managers can still open a deleted equipment inspection.
  if (record.deleted && !(record.kind === 'equipment' && canManageModule(ctx, 'equipment')))
    return false
  if (record.kind === 'training-record' || record.kind === 'training-skill') {
    const staff =
      record.kind === 'training-record'
        ? can(ctx, 'training.record.create')
        : canManageModule(ctx, 'training')
    return staff || canSeeRecord(ctx, tx, { prefix: 'training', personId: record.person })
  }
  const seen = await canSeeRecord(ctx, tx, {
    prefix: record.kind,
    ownerIds: [record.owner, record.secondOwner],
    siteId: record.site,
    personId: record.person,
  })
  return seen || (!!record.reviewed && hasOpenHazidSigningRequest(ctx, tx, record.reviewed))
}

/** Files of a person's private profile sections; see canAccessPersonPrivateDetails. */
function personalFiles(tx: Database, attachmentId: string) {
  return unionAll(
    tx
      .select({ personId: personFiles.personId })
      .from(personFiles)
      .where(eq(personFiles.attachmentId, attachmentId)),
    tx
      .select({ personId: people.id })
      .from(people)
      .where(eq(people.signatureAttachmentId, attachmentId)),
    tx
      .select({ personId: jobTitleTaskAcknowledgments.personId })
      .from(jobTitleTaskAcknowledgments)
      .where(eq(jobTitleTaskAcknowledgments.signatureAttachmentId, attachmentId)),
  )
}

/** Module records approved with this signature; form responses are looked up apart. */
function approvedRecords(tx: Database, attachmentId: string) {
  return tx
    .select({ subjectKey: flowGates.subjectKey, subjectId: flowGates.subjectId })
    .from(flowGates)
    .where(
      and(eq(flowGates.signatureAttachmentId, attachmentId), eq(flowGates.subjectType, 'module')),
    )
}

/** True when the caller may open the file; `tx` must be the caller's tenant transaction. */
export async function canOpenAttachment(
  ctx: RequestContext,
  tx: Database,
  id: string,
): Promise<boolean> {
  // The JSON lists hold ids in lower case.
  const attachmentId = id.toLowerCase()
  const [files, records, scoped, response, approved] = await Promise.all([
    personalFiles(tx, attachmentId),
    owningRecords(tx, attachmentId),
    scopedOwners(ctx, tx, attachmentId),
    canSeeOwningResponse(ctx, tx, attachmentId),
    approvedRecords(tx, attachmentId),
  ])
  const owners = files.length + records.length + scoped.length + approved.length
  if (response === null && owners === 0) return true
  if (response) return true
  if (files.some((file) => canAccessPersonPrivateDetails(ctx, file.personId))) return true
  if (scoped.some((row) => row.visible)) return true
  for (const record of records) if (await canSeeOwningRecord(ctx, tx, record)) return true
  for (const { subjectKey, subjectId } of approved)
    if (await canSeeGateRecord(ctx, tx, subjectKey, subjectId)) return true
  return false
}
