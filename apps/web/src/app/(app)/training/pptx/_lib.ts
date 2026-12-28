// Shared helpers for the PowerPoint-master surfaces: deck-target resolution
// (editor session, download route) and deck-file purge on deletion.

import { eq } from 'drizzle-orm'
import type { Database } from '@beaconhs/db'
import { attachments, trainingContentItems, trainingLessons } from '@beaconhs/db/schema'
import { attachmentIsUsed } from '@/lib/attachment-use'
import type { WopiDeckTarget } from '@/lib/wopi'

export const DECK_TABLE = {
  lesson: 'training_lessons',
  content_item: 'training_content_items',
} as const

type DeckMaster = {
  target: WopiDeckTarget
  targetId: string
  title: string
  backHref: string
  attachment: {
    id: string
    filename: string
    sizeBytes: number
    updatedAt: Date | null
  }
}

export function parseDeckTarget(raw: string): WopiDeckTarget | null {
  return raw === 'lesson' || raw === 'content_item' ? raw : null
}

/** Load the deck + its pptx master inside a tenant-scoped executor. Null when
 * the row is missing or the deck has no PowerPoint master. */
export async function loadDeckMaster(
  db: <T>(fn: (tx: Database) => Promise<T>) => Promise<T>,
  target: WopiDeckTarget,
  targetId: string,
): Promise<DeckMaster | null> {
  return db(async (tx) => {
    let title: string | null = null
    let backHref = '/training'
    let sourceAttachmentId: string | null = null

    if (target === 'lesson') {
      const [row] = await tx
        .select({
          title: trainingLessons.title,
          courseId: trainingLessons.courseId,
          sourceAttachmentId: trainingLessons.sourceAttachmentId,
        })
        .from(trainingLessons)
        .where(eq(trainingLessons.id, targetId))
        .limit(1)
      if (!row) return null
      title = row.title
      backHref = `/training/courses/${row.courseId}`
      sourceAttachmentId = row.sourceAttachmentId
    } else {
      const [row] = await tx
        .select({
          title: trainingContentItems.title,
          sourceAttachmentId: trainingContentItems.sourceAttachmentId,
        })
        .from(trainingContentItems)
        .where(eq(trainingContentItems.id, targetId))
        .limit(1)
      if (!row) return null
      title = row.title
      backHref = `/training/library/${targetId}`
      sourceAttachmentId = row.sourceAttachmentId
    }

    if (!sourceAttachmentId) return null
    const [att] = await tx
      .select({
        id: attachments.id,
        filename: attachments.filename,
        sizeBytes: attachments.sizeBytes,
        updatedAt: attachments.updatedAt,
      })
      .from(attachments)
      .where(eq(attachments.id, sourceAttachmentId))
      .limit(1)
    if (!att) return null

    return { target, targetId, title: title ?? 'Slides', backHref, attachment: att }
  })
}

/** A deck edits and deletes its master, so it may only adopt a file nothing else uses. */
export async function assertDeckMayOwnFile(
  tx: Database,
  target: WopiDeckTarget,
  targetId: string,
  attachmentId: string,
): Promise<void> {
  if (await attachmentIsUsed(tx, attachmentId, { table: DECK_TABLE[target], id: targetId }))
    throw new Error('Another record uses this PowerPoint file. Upload a copy of it instead.')
}

/**
 * Purge a deck's PPTX master when its lesson / library item is deleted. A file
 * that another record still uses is kept.
 */
export async function purgeDeckAssets(
  db: <T>(fn: (tx: Database) => Promise<T>) => Promise<T>,
  decks: { sourceAttachmentId: string | null }[],
): Promise<number> {
  const ids = new Set<string>()
  for (const deck of decks) {
    if (deck.sourceAttachmentId) ids.add(deck.sourceAttachmentId)
  }
  if (ids.size === 0) return 0

  return db(async (tx) => {
    let purged = 0
    for (const id of ids) {
      if (await attachmentIsUsed(tx, id)) continue
      const deleted = await tx
        .delete(attachments)
        .where(eq(attachments.id, id))
        .returning({ id: attachments.id })
      purged += deleted.length
    }
    // The attachment-delete trigger records a durable object-deletion intent
    // in this transaction. The worker retries the idempotent storage removal;
    // no best-effort second path can silently strand a PowerPoint object.
    return purged
  })
}
