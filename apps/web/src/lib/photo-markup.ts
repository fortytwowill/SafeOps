import 'server-only'

import { and, eq, sql } from 'drizzle-orm'
import type { Database } from '@beaconhs/db'
import { attachments, type Annotation } from '@beaconhs/db/schema'
import { attachmentIsUsed } from './attachment-use'

export const SHARED_PHOTO_ERROR =
  'Another record uses this photo, so its markup cannot be changed here. Upload a copy of the photo to mark it up.'

class SharedPhotoError extends Error {}

/**
 * Save the markup kept on the photo file itself. Every record that uses the file
 * shows it, so only the record named in `link` may use a file being changed.
 * Returns whether anything changed; run inside `orSharedPhotoError`.
 */
export async function savePhotoMarkup(
  tx: Database,
  attachmentId: string,
  link: { table: string; id: string },
  edits: { annotations: Annotation[] | null; caption?: string | null },
): Promise<boolean> {
  const [photo] = await tx
    .select({
      caption: attachments.caption,
      sameMarkup: sql<boolean>`coalesce(${attachments.annotations}, '[]'::jsonb) = ${JSON.stringify(edits.annotations ?? [])}::text::jsonb`,
    })
    .from(attachments)
    .where(and(eq(attachments.id, attachmentId), eq(attachments.kind, 'image')))
    .limit(1)
    .for('update')
  if (!photo) return false
  if (photo.sameMarkup && (edits.caption === undefined || edits.caption === photo.caption)) {
    return false
  }
  if (await attachmentIsUsed(tx, attachmentId, link)) throw new SharedPhotoError()
  await tx.update(attachments).set(edits).where(eq(attachments.id, attachmentId))
  return true
}

/** Roll the photo edit back and report a shared photo as a message the user can act on. */
export async function orSharedPhotoError<T>(
  edit: Promise<T>,
): Promise<T | typeof SHARED_PHOTO_ERROR> {
  try {
    return await edit
  } catch (error) {
    if (error instanceof SharedPhotoError) return SHARED_PHOTO_ERROR
    throw error
  }
}
