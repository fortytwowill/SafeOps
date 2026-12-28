'use server'

import { and, eq, isNull } from 'drizzle-orm'
import { revalidatePath } from 'next/cache'
import { attachments, equipmentItems } from '@beaconhs/db/schema'
import { assertCan } from '@beaconhs/tenant'
import { assertCanLinkAttachments } from '@/lib/attachment-linking'
import { attachmentIsUsed } from '@/lib/attachment-use'
import { recordAudit, recordAuditInTransaction } from '@/lib/audit'
import { requireRequestContext } from '@/lib/auth'
import { equipmentScopeWhere } from '@/lib/equipment-scope'
import { EQUIPMENT_FILE_KINDS, mergeEquipmentFileMetadata } from '@/lib/equipment/mutation-input'
import {
  optionalTextInput,
  requireEnumInput,
  requireRecordInput,
  requireUuidInput,
} from '@/lib/mutation-input'

// Tag an already-uploaded attachment as a file for this asset. The file is
// uploaded via the shared FileUploader (which inserts the `attachments` row);
// this stamps `exif.equipmentId` (plus category + optional label) so it surfaces
// under the Files tab.
export async function attachEquipmentFile(input: {
  itemId: string
  attachmentId: string
  kind: string
  label: string | null
}): Promise<{ ok: boolean; error?: string }> {
  const ctx = await requireRequestContext()
  assertCan(ctx, 'equipment.manage')
  let parsed: {
    itemId: string
    attachmentId: string
    kind: (typeof EQUIPMENT_FILE_KINDS)[number]
    label: string | null
  }
  try {
    const payload = requireRecordInput(input, 'Equipment file request')
    parsed = {
      itemId: requireUuidInput(payload.itemId, 'Equipment item'),
      attachmentId: requireUuidInput(payload.attachmentId, 'Attachment'),
      kind: requireEnumInput(payload.kind, EQUIPMENT_FILE_KINDS, 'File category'),
      label: optionalTextInput(payload.label, 'File label', 240),
    }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'Invalid file request.' }
  }

  let att: typeof attachments.$inferSelect
  try {
    att = await ctx.db(async (tx) => {
      const [item] = await tx
        .select({ id: equipmentItems.id })
        .from(equipmentItems)
        .where(
          and(
            eq(equipmentItems.id, parsed.itemId),
            isNull(equipmentItems.deletedAt),
            await equipmentScopeWhere(ctx, tx),
          ),
        )
        .limit(1)
        .for('update')
      if (!item) throw new Error('Equipment item was not found.')

      const [row] = await tx
        .select()
        .from(attachments)
        .where(eq(attachments.id, parsed.attachmentId))
        .limit(1)
        .for('update')
      if (!row) throw new Error('Uploaded file was not found.')
      if (row.uploadedBy !== ctx.userId) {
        throw new Error('Only the user who uploaded this file can attach it.')
      }
      await assertCanLinkAttachments(ctx, tx, [row.id], 'Uploaded file was not found.')
      const exif = mergeEquipmentFileMetadata(row.exif, parsed)
      // Removing a file here deletes it, so the asset may only take one nothing else uses.
      if (row.exif?.equipmentId !== parsed.itemId && (await attachmentIsUsed(tx, row.id))) {
        throw new Error('Another record uses this file. Upload a copy of it instead.')
      }
      const [updated] = await tx
        .update(attachments)
        .set({ exif })
        .where(eq(attachments.id, parsed.attachmentId))
        .returning()
      if (!updated) throw new Error('Uploaded file was not attached.')
      return updated
    })
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : 'The uploaded file could not be attached.',
    }
  }
  await recordAudit(ctx, {
    entityType: 'equipment',
    entityId: parsed.itemId,
    action: 'update',
    summary: `Uploaded file ${parsed.label ?? att.filename}`,
    after: {
      attachmentId: parsed.attachmentId,
      filename: att.filename,
      kind: parsed.kind,
      label: parsed.label,
    },
  })
  revalidatePath(`/equipment/${parsed.itemId}`)
  return { ok: true }
}

export async function deleteEquipmentFile(formData: FormData) {
  const ctx = await requireRequestContext()
  assertCan(ctx, 'equipment.manage')
  const itemId = requireUuidInput(formData.get('itemId'), 'Equipment item')
  const attachmentId = requireUuidInput(formData.get('attachmentId'), 'Attachment')

  await ctx.db(async (tx) => {
    const [item] = await tx
      .select({ id: equipmentItems.id })
      .from(equipmentItems)
      .where(and(eq(equipmentItems.id, itemId), await equipmentScopeWhere(ctx, tx)))
      .limit(1)
    if (!item) throw new Error('Equipment item was not found.')
    const [row] = await tx
      .select()
      .from(attachments)
      .where(eq(attachments.id, attachmentId))
      .limit(1)
      .for('update')
    if (!row || row.exif?.equipmentId !== itemId) {
      throw new Error('Equipment file was not found.')
    }
    const { equipmentId: _item, kind: _kind, label: _label, ...exif } = row.exif
    await tx.update(attachments).set({ exif }).where(eq(attachments.id, attachmentId))
    // A file another record also uses only leaves this asset. Deleting the row
    // enqueues its durable storage-object cleanup in this transaction; the audit
    // must commit with the same irreversible action.
    if (!(await attachmentIsUsed(tx, attachmentId))) {
      await tx.delete(attachments).where(eq(attachments.id, attachmentId))
    }
    await recordAuditInTransaction(tx, ctx, {
      entityType: 'equipment',
      entityId: itemId,
      action: 'delete',
      summary: `Removed file ${row.filename}`,
      before: { attachmentId, filename: row.filename },
    })
  })
  revalidatePath(`/equipment/${itemId}`)
}
