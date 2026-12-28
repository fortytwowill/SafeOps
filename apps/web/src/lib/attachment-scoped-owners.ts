import 'server-only'

// The owners of a stored file whose visibility rule is a SQL predicate or a
// permission. Each query is the rule of the owner's own page, named beside it.

import { and, eq, isNotNull, isNull, or, sql, type SQL } from 'drizzle-orm'
import { unionAll } from 'drizzle-orm/pg-core'
import type { Database } from '@beaconhs/db'
import {
  attachments,
  briefRuns,
  documentAcknowledgments,
  documentAcknowledgmentSessions,
  documents,
  documentVersions,
  equipmentItems,
  equipmentLogEntries,
  hazidHazards,
  journalEntries,
  journalEntryPhotos,
  people,
  ppeAnnualRecords,
  ppeInspectionAttachments,
  ppeInspectionCriteria,
  ppeInspections,
  ppeIssues,
  ppeItems,
  reportRuns,
  trainingClassAttendees,
  trainingContentItems,
  trainingCourseFiles,
  trainingCourses,
  trainingEnrollments,
  trainingLessonProgress,
  trainingLessons,
  trainingSkillTypeFiles,
} from '@beaconhs/db/schema'
import { can, type RequestContext } from '@beaconhs/tenant'
import { journalScopeWhere } from '@beaconhs/tenant/journal-scope'
import { moduleScopeWhere } from '@beaconhs/tenant/visibility'
import { getAuthorPersonId } from '@/app/(app)/journals/_lib'
import { documentReadFilter } from '@/lib/assistant/doc-access'
import { canReadBriefs } from '@/lib/briefs/access'
import { canFacilitateDocumentSignoff } from '@/lib/document-signoff-permission'
import { isUuid } from '@/lib/list-params'
import { canManageModule } from '@/lib/module-admin/guard'
import { reportRunVisibleWhere } from '@/lib/report-run-access'
import { ppeInspectionScopeWhere, ppeItemScopeWhere } from '@/lib/ppe-visibility'

/** A row for one owner; `undefined` is the scope helpers' "no extra filter". */
const visible = (scope: SQL | boolean | undefined) => ({
  visible: sql<boolean>`coalesce(${scope ?? true}, false)::boolean`.as('visible'),
})

/** /documents/[id], its reader, its download routes and its sign-off sheet. */
function documentOwners(ctx: RequestContext, tx: Database, attachmentId: string) {
  const manage = can(ctx, 'documents.manage')
  const live = isNull(documents.deletedAt)
  const readableVersion = manage
    ? live
    : and(
        live,
        documentReadFilter(ctx),
        isNotNull(documentVersions.publishedAt),
        sql`${can(ctx, 'documents.read')}`,
      )
  const signOffSheet = and(
    sql`${canFacilitateDocumentSignoff(ctx)}`,
    eq(documents.status, 'published'),
    isNotNull(documentAcknowledgmentSessions.id),
    isNull(documentAcknowledgmentSessions.deletedAt),
  )
  return [
    tx
      .select(visible(and(live, sql`${manage}`)))
      .from(documents)
      .where(eq(documents.sourceAttachmentId, attachmentId)),
    tx
      .select(visible(readableVersion))
      .from(documentVersions)
      .innerJoin(documents, eq(documents.id, documentVersions.documentId))
      .where(
        or(
          eq(documentVersions.contentAttachmentId, attachmentId),
          eq(documentVersions.docxAttachmentId, attachmentId),
          eq(documentVersions.pdfAttachmentId, attachmentId),
          eq(documentVersions.bodyPdfAttachmentId, attachmentId),
          eq(documentVersions.bookPdfAttachmentId, attachmentId),
        ),
      ),
    tx
      .select(visible(and(live, or(sql`${manage}`, signOffSheet))))
      .from(documentAcknowledgments)
      .innerJoin(documents, eq(documents.id, documentAcknowledgments.documentId))
      .leftJoin(
        documentAcknowledgmentSessions,
        eq(documentAcknowledgmentSessions.id, documentAcknowledgments.sessionId),
      )
      .where(eq(documentAcknowledgments.signatureAttachmentId, attachmentId)),
  ] as const
}

/**
 * Course material: the course, library and presenter pages for training staff,
 * and the player for a learner enrolled in the course. The player streams a
 * PowerPoint master through the document editor, never through its file link.
 */
function trainingOwners(ctx: RequestContext, tx: Database, attachmentId: string) {
  const manage = canManageModule(ctx, 'training')
  const present = manage || can(ctx, 'training.class.manage')
  const enrolled = sql`exists (
    select 1 from ${trainingEnrollments}
    inner join ${people} on ${people.id} = ${trainingEnrollments.personId}
    inner join ${trainingCourses} on ${trainingCourses.id} = ${trainingEnrollments.courseId}
    where ${trainingEnrollments.courseId} = ${trainingLessons.courseId}
      and ${people.userId} = ${ctx.userId}
      and ${trainingCourses.deletedAt} is null
  )`
  const inLesson = (played: SQL) =>
    or(
      sql`${manage}`,
      and(
        isNotNull(trainingLessons.id),
        isNull(trainingLessons.deletedAt),
        or(sql`${present}`, and(played, enrolled)),
      ),
    )
  return [
    tx
      .select(visible(inLesson(eq(trainingLessons.attachmentId, attachmentId))))
      .from(trainingLessons)
      .where(
        or(
          eq(trainingLessons.attachmentId, attachmentId),
          eq(trainingLessons.sourceAttachmentId, attachmentId),
        ),
      ),
    tx
      .select(visible(inLesson(eq(trainingContentItems.attachmentId, attachmentId))))
      .from(trainingContentItems)
      .leftJoin(trainingLessons, eq(trainingLessons.contentItemId, trainingContentItems.id))
      .where(
        or(
          eq(trainingContentItems.attachmentId, attachmentId),
          eq(trainingContentItems.sourceAttachmentId, attachmentId),
        ),
      ),
    tx
      .select(visible(manage))
      .from(trainingCourseFiles)
      .where(eq(trainingCourseFiles.attachmentId, attachmentId)),
    tx
      .select(visible(manage))
      .from(trainingSkillTypeFiles)
      .where(eq(trainingSkillTypeFiles.attachmentId, attachmentId)),
    tx
      .select(visible(or(sql`${manage}`, eq(people.userId, ctx.userId))))
      .from(trainingLessonProgress)
      .innerJoin(people, eq(people.id, trainingLessonProgress.personId))
      .where(eq(trainingLessonProgress.evaluationSignatureAttachmentId, attachmentId)),
    // Any member can open a class.
    tx
      .select(visible(true))
      .from(trainingClassAttendees)
      .where(eq(trainingClassAttendees.signatureAttachmentId, attachmentId)),
  ] as const
}

/** /equipment/[id]. */
async function equipmentOwners(ctx: RequestContext, tx: Database, attachmentId: string) {
  const scope = await moduleScopeWhere(ctx, tx, {
    prefix: 'equipment',
    siteCol: equipmentItems.currentSiteOrgUnitId,
    personCol: equipmentItems.currentHolderPersonId,
  })
  const item = visible(
    can(ctx, 'equipment.manage') ? scope : and(isNull(equipmentItems.deletedAt), scope),
  )
  // The Files tab keeps the item's id in the file's own details. It is read first
  // because row security keeps a cast inside the join from using the item's index.
  const [file] = await tx
    .select({ itemId: sql<string | null>`${attachments.exif}->>'equipmentId'` })
    .from(attachments)
    .where(eq(attachments.id, attachmentId))
  const filedUnder = file?.itemId && isUuid(file.itemId) ? file.itemId : null
  return [
    tx
      .select(item)
      .from(equipmentItems)
      .where(
        or(
          eq(equipmentItems.photoAttachmentId, attachmentId),
          eq(equipmentItems.manualAttachmentId, attachmentId),
        ),
      ),
    tx
      .select(item)
      .from(equipmentLogEntries)
      .innerJoin(equipmentItems, eq(equipmentItems.id, equipmentLogEntries.equipmentItemId))
      .where(eq(equipmentLogEntries.attachmentId, attachmentId)),
    tx
      .select(item)
      .from(equipmentItems)
      .where(filedUnder ? eq(equipmentItems.id, filedUnder) : sql`false`),
  ] as const
}

/** /ppe/[id] and /ppe/inspections. */
function ppeOwners(ctx: RequestContext, tx: Database, attachmentId: string) {
  return [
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
    tx
      .select(visible(ppeItemScopeWhere(ctx)))
      .from(ppeIssues)
      .innerJoin(ppeItems, eq(ppeItems.id, ppeIssues.itemId))
      .where(eq(ppeIssues.receiptSignatureAttachmentId, attachmentId)),
  ] as const
}

/** The rule needs the report catalogue, so it is worked out only for a report's own file. */
async function reportRunScope(ctx: RequestContext, tx: Database, attachmentId: string) {
  const [run] = await tx
    .select({ id: reportRuns.id })
    .from(reportRuns)
    .where(eq(reportRuns.pdfAttachmentId, attachmentId))
    .limit(1)
  return run ? reportRunVisibleWhere(ctx, tx) : false
}

/** One row per owner found, saying whether the caller may see it. */
export async function scopedOwners(ctx: RequestContext, tx: Database, attachmentId: string) {
  const journalAuthor = await getAuthorPersonId(ctx, tx)
  const equipment = await equipmentOwners(ctx, tx, attachmentId)
  return unionAll(
    tx
      .select(visible(journalScopeWhere(ctx, journalAuthor)))
      .from(journalEntryPhotos)
      .innerJoin(journalEntries, eq(journalEntries.id, journalEntryPhotos.entryId))
      .where(eq(journalEntryPhotos.attachmentId, attachmentId)),
    // Any member can open a profile and see its photo.
    tx.select(visible(true)).from(people).where(eq(people.photoAttachmentId, attachmentId)),
    // /hazard-assessments/hazards
    tx
      .select(visible(canManageModule(ctx, 'hazid')))
      .from(hazidHazards)
      .where(eq(hazidHazards.photoAttachmentId, attachmentId)),
    // /reports/schedules/[id]/runs/[runId]
    tx
      .select(visible(await reportRunScope(ctx, tx, attachmentId)))
      .from(reportRuns)
      .where(eq(reportRuns.pdfAttachmentId, attachmentId)),
    // /reports/briefs/[id]/runs/[runId]
    tx
      .select(visible(canReadBriefs(ctx)))
      .from(briefRuns)
      .where(eq(briefRuns.pdfAttachmentId, attachmentId)),
    ...documentOwners(ctx, tx, attachmentId),
    ...trainingOwners(ctx, tx, attachmentId),
    ...equipment,
    ...ppeOwners(ctx, tx, attachmentId),
  )
}
