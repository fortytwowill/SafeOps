// Which stored files belong to the answers of a form response. A database trigger
// on form_responses fills this table (0111_form_response_files.sql); application
// code only reads it.

import { foreignKey, index, pgTable, uniqueIndex, uuid } from 'drizzle-orm/pg-core'
import { id, timestamps } from './_helpers'
import { tenants } from './core'
import { formResponses } from './forms'

export const formResponseFiles = pgTable(
  'form_response_files',
  {
    id: id(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    responseId: uuid('response_id').notNull(),
    /** Tenant FK installed from ATTACHMENT_TENANT_REFERENCES (cascade on delete). */
    attachmentId: uuid('attachment_id').notNull(),
    ...timestamps,
  },
  (t) => ({
    attachmentResponseUx: uniqueIndex('form_response_files_attachment_response_ux').on(
      t.tenantId,
      t.attachmentId,
      t.responseId,
    ),
    responseIdx: index('form_response_files_response_idx').on(t.tenantId, t.responseId),
    responseFk: foreignKey({
      name: 'form_response_files_tenant_response_fk',
      columns: [t.tenantId, t.responseId],
      foreignColumns: [formResponses.tenantId, formResponses.id],
    }).onDelete('cascade'),
  }),
)
