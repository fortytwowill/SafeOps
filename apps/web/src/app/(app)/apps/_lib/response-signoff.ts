import 'server-only'

import { and, asc, eq, gte, inArray, isNotNull } from 'drizzle-orm'
import type { Database } from '@beaconhs/db'
import {
  attachments,
  formResponseSteps,
  formResponses,
  type FormSchemaV1,
} from '@beaconhs/db/schema'
import type { RequestContext } from '@beaconhs/tenant'
import { recordAuditInTransaction } from '@/lib/audit'
import { jsonEqual } from '@/lib/offline-drafts/model'

/** Shown when a change needs the record to be reopened first. */
export const CLOSED_RESPONSE_ERROR = 'This record is closed. Reopen it to make changes.'

/** The sign-off is over: only a reopen may change the record or its steps again. */
export function isFinalResponseStatus(status: string): boolean {
  return status === 'closed' || status === 'rejected'
}

/**
 * Reopening makes the content editable again, so the sign-off starts over. The
 * caller holds the response lock. Who had signed stays in the audit log.
 */
export async function clearResponseSignoff(tx: Database, ctx: RequestContext, responseId: string) {
  await removeSteps(tx, ctx, responseId, 0)
  await tx
    .update(formResponses)
    .set({ currentStep: null, workflowState: null })
    .where(eq(formResponses.id, responseId))
}

/**
 * A signature covers the answers as they were. When an answer changes, the first
 * signed step that covered it, and every step after that one, must be done again.
 * A section filled in at a later step was not covered by the steps before it.
 * The caller holds the response lock.
 */
export async function clearSignaturesOfChangedAnswers(
  tx: Database,
  ctx: RequestContext,
  edit: {
    responseId: string
    schema: FormSchemaV1
    before: Record<string, unknown>
    after: Record<string, unknown>
  },
): Promise<void> {
  const { responseId, schema, before, after } = edit
  const changed = (key: string) => !jsonEqual(before[key] ?? null, after[key] ?? null)
  const steps = schema.workflow.steps
  const sequences = schema.sections
    .filter((section) =>
      section.repeating ? changed(section.id) : section.fields.some((field) => changed(field.id)),
    )
    .map((section) =>
      Math.max(
        0,
        steps.findIndex((step) => step.key === section.step),
      ),
    )
  if (sequences.length === 0) return
  const [signed] = await tx
    .select({ stepKey: formResponseSteps.stepKey, sequence: formResponseSteps.sequence })
    .from(formResponseSteps)
    .where(
      and(
        eq(formResponseSteps.tenantId, ctx.tenantId),
        eq(formResponseSteps.responseId, responseId),
        isNotNull(formResponseSteps.signatureAttachmentId),
        gte(formResponseSteps.sequence, Math.min(...sequences)),
      ),
    )
    .orderBy(asc(formResponseSteps.sequence))
    .limit(1)
  if (!signed) return
  await removeSteps(tx, ctx, responseId, signed.sequence)
  const [current] = await tx
    .select({ workflowState: formResponses.workflowState })
    .from(formResponses)
    .where(eq(formResponses.id, responseId))
  await tx
    .update(formResponses)
    .set({
      currentStep: signed.stepKey,
      workflowState: current?.workflowState && {
        ...current.workflowState,
        steps: current.workflowState.steps.map((step) =>
          step.sequence < signed.sequence
            ? step
            : { stepKey: step.stepKey, sequence: step.sequence, status: 'pending' as const },
        ),
      },
    })
    .where(eq(formResponses.id, responseId))
}

async function removeSteps(
  tx: Database,
  ctx: RequestContext,
  responseId: string,
  fromSequence: number,
): Promise<void> {
  const cleared = await tx
    .delete(formResponseSteps)
    .where(
      and(
        eq(formResponseSteps.tenantId, ctx.tenantId),
        eq(formResponseSteps.responseId, responseId),
        gte(formResponseSteps.sequence, fromSequence),
      ),
    )
    .returning()
  if (cleared.length === 0) return
  const signatures = cleared.flatMap((step) => step.signatureAttachmentId ?? [])
  if (signatures.length > 0) {
    await tx
      .delete(attachments)
      .where(
        and(
          eq(attachments.tenantId, ctx.tenantId),
          inArray(attachments.id, signatures),
          eq(attachments.kind, 'signature'),
        ),
      )
  }
  await recordAuditInTransaction(tx, ctx, {
    entityType: 'form_response',
    entityId: responseId,
    action: 'update',
    summary: 'Sign-off cleared',
    metadata: {
      clearedSteps: cleared.map((step) => ({
        stepKey: step.stepKey,
        status: step.status,
        signedAt: step.signedAt?.toISOString() ?? null,
        signedByTenantUserId: step.signedByTenantUserId,
        signedByPersonId: step.signedByPersonId,
        comment: step.comment,
      })),
    },
  })
}
