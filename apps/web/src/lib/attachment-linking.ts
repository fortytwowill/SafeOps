import 'server-only'

// Which files a caller may attach to a record. A record makes its files visible
// to everyone who can see the record, so a file may only be linked by someone
// who can open it already. A new upload has no owner yet and passes.
//
// Call these before the link is written. Leave out the files the same record
// already has: whoever may edit the record may save them again, even without
// being able to open them.

import { and, eq, inArray, sql } from 'drizzle-orm'
import type { Database } from '@beaconhs/db'
import { attachments, formResponseFiles, formResponses } from '@beaconhs/db/schema'
import type { RequestContext } from '@beaconhs/tenant'
import { canOpenAttachment } from './attachment-access'
import { ATTACHMENT_NOT_FOUND } from './attachment-validation'

/** The files the caller may not link: missing ones and ones they cannot open. */
async function unlinkable(
  ctx: RequestContext,
  tx: Database,
  attachmentIds: readonly string[],
): Promise<string[]> {
  const ids = [...new Set(attachmentIds.map((id) => id.toLowerCase()))]
  if (ids.length === 0) return []
  const rows = await tx
    .select({ id: attachments.id })
    .from(attachments)
    .where(and(eq(attachments.tenantId, ctx.tenantId), inArray(attachments.id, ids)))
  const found = new Set(rows.map((row) => row.id))
  const refused: string[] = []
  for (const id of ids)
    if (!found.has(id) || !(await canOpenAttachment(ctx, tx, id))) refused.push(id)
  return refused
}

/** `attachmentIds` must be uuids that the record does not have yet. */
export async function canLinkAttachments(
  ctx: RequestContext,
  tx: Database,
  attachmentIds: readonly string[],
): Promise<boolean> {
  return (await unlinkable(ctx, tx, attachmentIds)).length === 0
}

/** Throws the "not found" error of the calling action, so a hidden file looks like a missing one. */
export async function assertCanLinkAttachments(
  ctx: RequestContext,
  tx: Database,
  attachmentIds: readonly string[],
  notFoundMessage: string = ATTACHMENT_NOT_FOUND,
): Promise<void> {
  if (!(await canLinkAttachments(ctx, tx, attachmentIds))) throw new Error(notFoundMessage)
}

/**
 * Checks the files in form answers that are about to be saved. `answers` is the
 * JSON to be stored in `data` or `draft_data`. The database function that records
 * the owner of an answer's file also reads the ids here, so both see the same
 * files. Returns a validation error, or null when the answers may be saved.
 */
export async function answerFileError(
  ctx: RequestContext,
  tx: Database,
  responseId: string | null,
  answers: Record<string, unknown>,
): Promise<{ fieldId: string; message: string } | null> {
  const stored = responseId
    ? sql`
      except select ${formResponseFiles.attachmentId} from ${formResponseFiles}
        where ${formResponseFiles.responseId} = ${responseId}
      except select form_answer_file_ids(${formResponses.data}) from ${formResponses}
        where ${formResponses.id} = ${responseId}
      except select form_answer_file_ids(${formResponses.draftData}) from ${formResponses}
        where ${formResponses.id} = ${responseId}`
    : sql``
  const added = await tx.execute<{ id: string }>(
    sql`select form_answer_file_ids(${JSON.stringify(answers)}::jsonb) as id ${stored}`,
  )
  const [refused] = await unlinkable(
    ctx,
    tx,
    [...added].map((row) => row.id),
  )
  if (!refused) return null
  const field = Object.entries(answers).find(([, value]) =>
    JSON.stringify(value)?.toLowerCase().includes(refused),
  )
  return { fieldId: field?.[0] ?? '', message: ATTACHMENT_NOT_FOUND }
}
