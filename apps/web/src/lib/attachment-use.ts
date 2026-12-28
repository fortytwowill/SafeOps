import 'server-only'

import { sql } from 'drizzle-orm'
import { ATTACHMENT_TENANT_REFERENCES, type Database } from '@beaconhs/db'

/**
 * Whether any record uses this file, leaving out the one named in `except`.
 * Being able to open a file is enough to link it, but not to edit or delete it:
 * a record may do that only to a file nothing else uses.
 */
export async function attachmentIsUsed(
  tx: Database,
  attachmentId: string,
  except?: { table: 'training_lessons' | 'training_content_items'; id: string },
): Promise<boolean> {
  const uses = ATTACHMENT_TENANT_REFERENCES.filter(
    // The upload's own receipt, not a record that uses the file.
    ({ table }) => table !== 'attachment_upload_reservations',
  ).map(({ table, column }) => {
    const other = except?.table === table ? sql`and id <> ${except.id}` : sql``
    return sql`exists (
      select 1 from ${sql.identifier(table)}
      where ${sql.identifier(column)} = ${attachmentId} ${other}
    )`
  })
  // The equipment Files tab keeps its item in the file's own details.
  uses.push(sql`exists (
    select 1 from attachments where id = ${attachmentId} and exif ->> 'equipmentId' is not null
  )`)
  const [row] = await tx.execute<{ used: boolean }>(
    sql`select (${sql.join(uses, sql` or `)}) as used`,
  )
  return row!.used
}
