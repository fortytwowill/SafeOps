import { escapeHtml } from '@beaconhs/email-render'
import { isValidEmailAddress, resolveEffectiveTransport } from '@beaconhs/emails'
import { PRODUCT_NAME } from '@/lib/brand'
import { getPlatformEmailRaw } from './email-config'

/**
 * Operator address for in-app bug reports, or null when reporting is off. Off
 * means no valid BUG_REPORT_EMAIL, or the platform email kill switch / no
 * provider, which is the same policy the worker applies at delivery.
 */
export async function bugReportDestination(): Promise<string | null> {
  const to = process.env.BUG_REPORT_EMAIL?.trim() ?? ''
  if (!isValidEmailAddress(to)) return null
  const delivery = resolveEffectiveTransport(await getPlatformEmailRaw(), null, {
    tenantScoped: false,
  })
  return delivery.kind === 'transport' ? to : null
}

export function buildBugReportEmail(report: {
  description: string
  pathname: string
  pageTitle?: string
  viewport?: string
  userAgent: string
  reporterName: string
  reporterEmail: string
  impersonating?: string
  tenantName: string
  tenantId: string
  locale: string
  baseUrl: string
  version: string
  hasScreenshot: boolean
}): { subject: string; text: string; html: string } {
  const firstLine =
    report.description
      .split('\n')
      .map((line) => line.trim())
      .find((line) => line.length > 0) ?? ''
  const summary = firstLine.length > 80 ? `${firstLine.slice(0, 79)}…` : firstLine
  const subject = `${PRODUCT_NAME} bug report: ${summary}`

  const rows: Array<[string, string]> = [
    ['Reporter', `${report.reporterName} <${report.reporterEmail}>`],
  ]
  if (report.impersonating) rows.push(['Impersonating', report.impersonating])
  rows.push(
    ['Workspace', `${report.tenantName} (${report.tenantId})`],
    ['Page', `${report.baseUrl}${report.pathname}`],
  )
  if (report.pageTitle) rows.push(['Page title', report.pageTitle])
  if (report.viewport) rows.push(['Viewport', report.viewport])
  rows.push(
    ['Browser', report.userAgent],
    ['Language', report.locale],
    ['Version', report.version],
    ['Screenshot', report.hasScreenshot ? 'attached' : 'none'],
  )

  const text = [report.description, '', ...rows.map(([label, value]) => `${label}: ${value}`)].join(
    '\n',
  )
  const rowHtml = rows
    .map(
      ([label, value]) =>
        `<tr><th align="left" style="padding:4px 12px 4px 0;vertical-align:top;color:#475569;font-weight:600;">${escapeHtml(label)}</th><td style="padding:4px 0;vertical-align:top;word-break:break-word;">${escapeHtml(value)}</td></tr>`,
    )
    .join('')
  const html = `<div style="font-family:system-ui,Segoe UI,Arial,sans-serif;color:#0f172a;max-width:680px;"><div style="font-size:14px;line-height:1.6;white-space:pre-wrap;">${escapeHtml(report.description)}</div><table style="margin-top:16px;border-collapse:collapse;font-size:13px;">${rowHtml}</table></div>`

  return { subject, text, html }
}
