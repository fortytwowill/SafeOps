import 'server-only'

import { sql, type SQL } from 'drizzle-orm'
import { ATTACHMENT_TENANT_REFERENCES, type Database } from '@beaconhs/db'

/** Records that keep their files as a JSON list of ids, which no foreign key covers. */
const ATTACHMENT_ID_LISTS = [
  ['equipment_inspection_record_criteria', 'photo_attachment_ids'],
  ['inspection_record_criteria', 'photo_attachment_ids'],
  ['safe_distance_records', 'attachment_ids'],
] as const

/**
 * Whether any record uses this file, leaving out the one named in `except`.
 * Being able to open a file is enough to link it, but not to edit or delete it:
 * a record may do that only to a file nothing else uses.
 */
export async function attachmentIsUsed(
  tx: Database,
  attachmentId: string,
  except?: { table: string; id: string },
): Promise<boolean> {
  const used = (table: string, match: SQL) => sql`exists (
    select 1 from ${sql.identifier(table)}
    where ${match} ${except?.table === table ? sql`and id <> ${except.id}` : sql``}
  )`
  const uses = ATTACHMENT_TENANT_REFERENCES.filter(
    // The upload's own receipt, not a record that uses the file.
    ({ table }) => table !== 'attachment_upload_reservations',
  ).map(({ table, column }) => used(table, sql`${sql.identifier(column)} = ${attachmentId}`))
  for (const [table, column] of ATTACHMENT_ID_LISTS) {
    uses.push(
      used(table, sql`${sql.identifier(column)} @> jsonb_build_array(${attachmentId}::text)`),
    )
  }
  // The equipment Files tab keeps its item in the file's own details.
  uses.push(sql`exists (
    select 1 from attachments where id = ${attachmentId} and exif ->> 'equipmentId' is not null
  )`)
  const [row] = await tx.execute<{ used: boolean }>(
    sql`select (${sql.join(uses, sql` or `)}) as used`,
  )
  return row!.used
}
