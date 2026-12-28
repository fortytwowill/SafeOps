// Server-only helper: email a journal-entry recap. Recipients = the tenant's
// 'journal' notification recipients, plus the entry's supervisor and author.

import { and, eq, isNull, sql } from 'drizzle-orm'
import { alias } from 'drizzle-orm/pg-core'
import { resolveNotificationAudienceEmails } from '@beaconhs/events'
import { enqueueEmail } from '@beaconhs/jobs'
import { sanitizeDocumentHtml } from '@beaconhs/forms-core'
import { journalEntries, orgUnits, people } from '@beaconhs/db/schema'
import type { RequestContext } from '@beaconhs/tenant'
import { createSystemTranslator } from '@beaconhs/i18n/messages'
import { recordAudit } from '@/lib/audit'
import { actingUserEmailIdentity } from '@/lib/email-sender'
import { getAuthorPersonId } from './_lib'
import {
  journalCanReadAll,
  journalScopeWhere,
  journalAuthorPersonId,
} from '@beaconhs/tenant/journal-scope'
import { textToHtml } from './_format'

const authorPerson = alias(people, 'jmail_author')
const supPerson = alias(people, 'jmail_sup')

/** The address of a person who still works here; the recap must not follow people who left. */
const activeEmail = (person: typeof authorPerson | typeof supPerson) =>
  sql<
    string | null
  >`case when ${and(eq(person.status, 'active'), isNull(person.deletedAt))} then ${person.email} end`

function esc(s: string | null | undefined): string {
  if (s == null) return ''
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

export async function sendJournalEntryEmail(ctx: RequestContext, entryId: string): Promise<number> {
  // Visibility-scoped exactly like the entry mutations (_actions.ts scopedWhere):
  // a journals.read.self user must not be able to email another author's journal
  // by id, and soft-deleted entries are never sent.
  const authorPersonId = journalCanReadAll(ctx) ? null : await getAuthorPersonId(ctx)
  const entryWhere = and(
    eq(journalEntries.id, entryId),
    isNull(journalEntries.deletedAt),
    journalScopeWhere(ctx, authorPersonId),
  )

  const data = await ctx.db(async (tx) => {
    const [e] = await tx
      .select({
        entry: journalEntries,
        siteName: orgUnits.name,
        authorFirst: authorPerson.firstName,
        authorLast: authorPerson.lastName,
        authorEmail: activeEmail(authorPerson),
        supEmail: activeEmail(supPerson),
      })
      .from(journalEntries)
      .leftJoin(orgUnits, eq(orgUnits.id, journalEntries.siteOrgUnitId))
      .leftJoin(authorPerson, eq(authorPerson.id, journalAuthorPersonId()))
      .leftJoin(supPerson, eq(supPerson.id, journalEntries.supervisorPersonId))
      .where(entryWhere)
      .limit(1)
    if (!e) return null

    const recip = await resolveNotificationAudienceEmails(tx, ctx.tenantId, 'journal')
    return { e, recip }
  })
  if (!data) return 0

  const to = Array.from(
    new Set(
      [...data.recip, data.e.supEmail, data.e.authorEmail].filter(
        (x): x is string => !!x && x.includes('@'),
      ),
    ),
  )
  if (to.length === 0) return 0

  const entry = data.e.entry
  const t = createSystemTranslator(ctx.defaultLocale)
  const author = `${data.e.authorFirst ?? ''} ${data.e.authorLast ?? ''}`.trim() || t('Unknown')
  const subject = t('Journal · {value0} · {value1}', {
    value0: entry.reference,
    value1: entry.entryDate,
  })
  const text = [
    entry.title ?? t('Journal entry'),
    '',
    t('Reference: {value0}', { value0: entry.reference }),
    t('Date: {value0}', { value0: entry.entryDate }),
    t('By: {value0}', { value0: author }),
    t('Location: {value0}', { value0: data.e.siteName ?? '—' }),
    '',
    entry.bodyText ?? '',
  ].join('\n')
  const html = `
    <div style="font-family:system-ui,Segoe UI,Arial,sans-serif;color:#0f172a;max-width:680px;">
      <h2 style="margin:0 0 4px">${esc(entry.title ?? t('Journal entry'))}</h2>
      <div style="color:#64748b;font-size:13px;margin-bottom:16px;">
        ${esc(entry.reference)} · ${esc(entry.entryDate)} · ${esc(author)}${
          data.e.siteName ? ` · ${esc(data.e.siteName)}` : ''
        }
      </div>
      <div style="font-size:14px;line-height:1.6;">${
        sanitizeDocumentHtml(entry.bodyHtml || textToHtml(entry.bodyText)) || t('(no content)')
      }</div>
    </div>`

  await enqueueEmail({
    to,
    subject,
    html,
    text,
    ...(await actingUserEmailIdentity(ctx)),
    meta: {
      tenantId: ctx.tenantId,
      category: 'journal',
      subjectType: 'journal_entry',
      subjectId: entryId,
    },
  })
  await recordAudit(ctx, {
    entityType: 'journal_entry',
    entityId: entryId,
    action: 'update',
    summary: t('Emailed to {value0} {value1}', {
      value0: to.length,
      value1: t(to.length === 1 ? 'recipient' : 'recipients'),
    }),
  })
  return to.length
}
