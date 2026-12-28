import 'server-only'

import { and, eq, inArray } from 'drizzle-orm'
import type { Database } from '@beaconhs/db'
import { attachments, formResponseSteps, formResponses } from '@beaconhs/db/schema'

/** Shown when a change needs the record to be reopened first. */
export const CLOSED_RESPONSE_ERROR = 'This record is closed. Reopen it to make changes.'

/** The sign-off is over: only a reopen may change the record or its steps again. */
export function isFinalResponseStatus(status: string): boolean {
  return status === 'closed' || status === 'rejected'
}

/**
 * Reopening makes the content editable again, so the sign-off starts over. The
 * caller holds the response lock, and records the returned steps in the audit log.
 */
export async function clearResponseSignoff(tx: Database, tenantId: string, responseId: string) {
  const cleared = await tx
    .delete(formResponseSteps)
    .where(
      and(eq(formResponseSteps.tenantId, tenantId), eq(formResponseSteps.responseId, responseId)),
    )
    .returning()
  const signatures = cleared.flatMap((step) => step.signatureAttachmentId ?? [])
  if (signatures.length > 0) {
    await tx
      .delete(attachments)
      .where(
        and(
          eq(attachments.tenantId, tenantId),
          inArray(attachments.id, signatures),
          eq(attachments.kind, 'signature'),
        ),
      )
      .returning({ id: attachments.id })
  }
  await tx
    .update(formResponses)
    .set({ currentStep: null, workflowState: null })
    .where(eq(formResponses.id, responseId))
  return cleared.map((step) => ({
    stepKey: step.stepKey,
    status: step.status,
    signedAt: step.signedAt?.toISOString() ?? null,
    signedByTenantUserId: step.signedByTenantUserId,
    signedByPersonId: step.signedByPersonId,
    comment: step.comment,
  }))
}
