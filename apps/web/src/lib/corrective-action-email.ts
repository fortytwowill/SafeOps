import { htmlToText, sanitizeDocumentHtml } from '@beaconhs/forms-core'
import type { AppLocale } from '@beaconhs/i18n'
import { createSystemTranslator, systemEnumLabel } from '@beaconhs/i18n/messages'

type CorrectiveActionSummaryEmailInput = {
  reference: string
  title: string
  severity: string
  status: string
  assignedTo: string | null
  assignedBy: string | null
  location: string | null
  assignedOn: string | null
  dueOn: string | null
  message: string | null
  description: string | null
  rootCause: string | null
  actionTaken: string | null
  url: string
}

export function renderCorrectiveActionSummaryEmail(
  input: CorrectiveActionSummaryEmailInput,
  locale: AppLocale,
): { html: string; text: string } {
  const t = createSystemTranslator(locale)
  const descriptionHtml = richHtmlOrFallback(input.description, t('(none)'))
  const rootCauseHtml = richHtmlOrFallback(input.rootCause)
  const actionTakenHtml = richHtmlOrFallback(input.actionTaken)
  const descriptionText = htmlToText(input.description) || t('(none)')
  const rootCauseText = htmlToText(input.rootCause)
  const actionTakenText = htmlToText(input.actionTaken)

  const text = [
    t('CORRECTIVE ACTION'),
    `${input.reference} · ${input.title}`,
    '',
    t('Severity: {value0}', { value0: systemEnumLabel(locale, input.severity) }),
    t('Status: {value0}', { value0: systemEnumLabel(locale, input.status) }),
    t('Assigned to: {value0}', { value0: input.assignedTo ?? '—' }),
    t('Assigned by: {value0}', { value0: input.assignedBy ?? '—' }),
    t('Location: {value0}', { value0: input.location ?? '—' }),
    t('Assigned on: {value0}', { value0: input.assignedOn ?? '—' }),
    t('Due on: {value0}', { value0: input.dueOn ?? '—' }),
    '',
    input.message ? `${t('Note: {value0}', { value0: input.message })}\n` : '',
    t('Description:'),
    descriptionText,
    '',
    rootCauseText ? `${t('Root cause:')}\n${rootCauseText}\n` : '',
    actionTakenText ? `${t('Action taken:')}\n${actionTakenText}\n` : '',
    t('View the record: {value0}', { value0: input.url }),
  ]
    .filter((line) => line !== '')
    .join('\n')

  const html = `
    <div style="font-family:system-ui,Segoe UI,Arial,sans-serif;color:#0f172a;max-width:720px;">
      <h2 style="margin:0 0 4px;font-size:18px;">${escapeHtml(input.title)}</h2>
      <div style="color:#64748b;font-size:13px;margin-bottom:12px;">
        ${escapeHtml(input.reference)} ·
        ${t('severity {value0}', { value0: escapeHtml(systemEnumLabel(locale, input.severity)) })} ·
        ${t('status {value0}', { value0: escapeHtml(systemEnumLabel(locale, input.status)) })}
      </div>
      ${
        input.message
          ? `<div style="border-left:3px solid #1971c2;padding:8px 12px;background:#e7f5ff;margin-bottom:12px;font-size:13px;">${escapeHtml(input.message)}</div>`
          : ''
      }
      <table style="border-collapse:collapse;font-size:13px;margin-bottom:12px;">
        <tr><td style="padding:4px 12px 4px 0;color:#64748b;">${t('Assigned to')}</td>
            <td style="padding:4px 0;">${escapeHtml(input.assignedTo ?? '—')}</td></tr>
        <tr><td style="padding:4px 12px 4px 0;color:#64748b;">${t('Assigned by')}</td>
            <td style="padding:4px 0;">${escapeHtml(input.assignedBy ?? '—')}</td></tr>
        <tr><td style="padding:4px 12px 4px 0;color:#64748b;">${t('Location')}</td>
            <td style="padding:4px 0;">${escapeHtml(input.location ?? '—')}</td></tr>
        <tr><td style="padding:4px 12px 4px 0;color:#64748b;">${t('Assigned on')}</td>
            <td style="padding:4px 0;">${escapeHtml(input.assignedOn ?? '—')}</td></tr>
        <tr><td style="padding:4px 12px 4px 0;color:#64748b;">${t('Due on')}</td>
            <td style="padding:4px 0;">${escapeHtml(input.dueOn ?? '—')}</td></tr>
      </table>
      <h3 style="margin:18px 0 4px;font-size:14px;">${t('Description')}</h3>
      <div style="font-size:13px;">${descriptionHtml}</div>
      ${
        rootCauseHtml
          ? `<h3 style="margin:18px 0 4px;font-size:14px;">${t('Root cause')}</h3>
             <div style="font-size:13px;">${rootCauseHtml}</div>`
          : ''
      }
      ${
        actionTakenHtml
          ? `<h3 style="margin:18px 0 4px;font-size:14px;">${t('Action taken')}</h3>
             <div style="font-size:13px;">${actionTakenHtml}</div>`
          : ''
      }
      <p style="margin:18px 0 0;font-size:13px;">
        <a href="${escapeHtml(input.url)}" style="color:#1971c2;">${t('Open the corrective action')}</a>
      </p>
    </div>
  `

  return { html, text }
}

function richHtmlOrFallback(value: string | null, fallback = ''): string {
  const clean = sanitizeDocumentHtml(value ?? '')
  return htmlToText(clean) ? clean : fallback
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}
