import 'server-only'

import { and, eq, inArray, isNull, sql } from 'drizzle-orm'
import { unionAll } from 'drizzle-orm/pg-core'
import type { Database } from '@beaconhs/db'
import {
  flowGates,
  formResponseFiles,
  formResponses,
  formResponseSteps,
  formTemplates,
  hazidAssessmentAppResponses,
  hazidAssessments,
} from '@beaconhs/db/schema'
import type { RequestContext } from '@beaconhs/tenant'
import { canSeeRecord, moduleScopeWhere } from '@beaconhs/tenant/visibility'
import { templateAccessWhere } from '@/app/(app)/apps/_lib/access'
import { getEffectiveRoleKeys } from '@/lib/effective-roles'
import { hasOpenHazidSigningRequest } from '@/lib/hazid-signing-request'

function owningResponses(tx: Database, attachmentId: string) {
  return unionAll(
    tx
      .select({ id: formResponseFiles.responseId })
      .from(formResponseFiles)
      .where(eq(formResponseFiles.attachmentId, attachmentId)),
    tx
      .select({ id: formResponses.id })
      .from(formResponses)
      .where(eq(formResponses.pdfAttachmentId, attachmentId)),
    tx
      .select({ id: formResponseSteps.responseId })
      .from(formResponseSteps)
      .where(eq(formResponseSteps.signatureAttachmentId, attachmentId)),
    tx
      .select({ id: flowGates.subjectId })
      .from(flowGates)
      .where(
        and(
          eq(flowGates.signatureAttachmentId, attachmentId),
          eq(flowGates.subjectType, 'form_template'),
        ),
      ),
  )
}

/**
 * Whether the caller may see a form response that owns the file, by the rule of
 * /apps/responses/[id]. The answers of an app filled in inside a hazard assessment
 * are also shown by the assessment and its signing review, so they follow it too.
 * Null when no response owns the file.
 */
export async function canSeeOwningResponse(
  ctx: RequestContext,
  tx: Database,
  attachmentId: string,
): Promise<boolean | null> {
  const owners = await owningResponses(tx, attachmentId)
  if (owners.length === 0) return null
  const scope = await moduleScopeWhere(ctx, tx, {
    prefix: 'forms.response',
    ownerCols: [formResponses.submittedBy],
    siteCol: formResponses.siteOrgUnitId,
    personCol: formResponses.subjectPersonId,
  })
  const access = templateAccessWhere(ctx, await getEffectiveRoleKeys(ctx, tx), 'browse-records')
  const rows = await tx
    .select({
      visible: sql<boolean>`coalesce(${and(isNull(formResponses.deletedAt), access, scope)}, false)`,
      assessmentId: hazidAssessments.id,
      reportedBy: hazidAssessments.reportedByTenantUserId,
      siteId: hazidAssessments.siteOrgUnitId,
    })
    .from(formResponses)
    .innerJoin(formTemplates, eq(formTemplates.id, formResponses.templateId))
    .leftJoin(
      hazidAssessmentAppResponses,
      eq(hazidAssessmentAppResponses.responseId, formResponses.id),
    )
    .leftJoin(
      hazidAssessments,
      and(
        eq(hazidAssessments.id, hazidAssessmentAppResponses.assessmentId),
        isNull(hazidAssessments.deletedAt),
      ),
    )
    .where(
      inArray(
        formResponses.id,
        owners.map((owner) => owner.id),
      ),
    )
  if (rows.some((row) => row.visible)) return true
  for (const row of rows) {
    if (!row.assessmentId) continue
    const seen = await canSeeRecord(ctx, tx, {
      prefix: 'hazid',
      ownerIds: [row.reportedBy],
      siteId: row.siteId,
    })
    if (seen || (await hasOpenHazidSigningRequest(ctx, tx, row.assessmentId))) return true
  }
  return false
}
