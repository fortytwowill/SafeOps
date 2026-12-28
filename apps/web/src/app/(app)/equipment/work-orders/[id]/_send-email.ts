// Server-only helper to email an equipment work order. Sends a recap
// with the WO summary, status, equipment, priority, assignee + reporter
// and the description / action-taken text. Recipients are explicit, plus the
// assigned user when they have an email address.

import { assertRecordEmailAllowed } from '@/lib/record-email-limit'
import { and, eq, isNull } from 'drizzle-orm'
import {
  equipmentItems,
  equipmentWorkOrders,
  people,
  tenantUsers,
  users as user,
} from '@beaconhs/db/schema'
import type { RequestContext } from '@beaconhs/tenant'
import { INTL_LOCALE } from '@beaconhs/i18n'
import { createSystemTranslator, systemEnumLabel } from '@beaconhs/i18n/messages'
import { formatDateTime } from '@/lib/datetime'
import { actingUserEmailIdentity } from '@/lib/email-sender'
import { recordAudit } from '@/lib/audit'

export async function sendWorkOrderEmail(
  ctx: RequestContext,
  workOrderId: string,
  options?: {
    recipients?: string[]
    cc?: string[]
    subjectPrefix?: string
    messageOverride?: string
  },
): Promise<{ recipientCount: number } | null> {
  const data = await ctx.db(async (tx) => {
    const [row] = await tx
      .select({
        wo: equipmentWorkOrders,
        item: equipmentItems,
        assigneeMembership: tenantUsers,
        assigneeUser: user,
        reporter: people,
      })
      .from(equipmentWorkOrders)
      .leftJoin(equipmentItems, eq(equipmentItems.id, equipmentWorkOrders.itemId))
      .leftJoin(tenantUsers, eq(tenantUsers.id, equipmentWorkOrders.assignedToTenantUserId))
      .leftJoin(user, eq(user.id, tenantUsers.userId))
      .leftJoin(people, eq(people.id, equipmentWorkOrders.reportedByPersonId))
      .where(and(eq(equipmentWorkOrders.id, workOrderId), isNull(equipmentWorkOrders.deletedAt)))
      .limit(1)
    if (!row) return null

    return { ...row }
  })
  if (!data) return null

  // Explicit recipients (+ the assignee, who the work order is for) — no blast
  // to every active tenant user.
  const primary = Array.from(
    new Set([
      ...(options?.recipients ?? []).filter((s) => /@/.test(s)),
      ...(data.assigneeUser?.email ? [data.assigneeUser.email] : []),
    ]),
  )
  const primaryCanonical = new Set(primary.map((address) => address.toLowerCase()))
  const cc = Array.from(
    new Set(
      (options?.cc ?? []).filter(
        (address) => /@/.test(address) && !primaryCanonical.has(address.toLowerCase()),
      ),
    ),
  )
  // The queue delivers one private copy per address and has no Cc header.
  const to = [...primary, ...cc]
  if (to.length === 0) return null
  await assertRecordEmailAllowed(ctx, to)
  const intlTag = INTL_LOCALE[ctx.defaultLocale]
  const t = createSystemTranslator(ctx.defaultLocale)

  const assigneeName =
    data.assigneeUser?.name ?? data.assigneeMembership?.displayName ?? t('Unassigned')
  const reporterName = data.reporter ? `${data.reporter.firstName} ${data.reporter.lastName}` : '—'
  const equipmentLine = data.item
    ? `${data.item.assetTag ?? ''} ${data.item.name ?? ''}`.trim()
    : '—'

  const subject =
    (options?.subjectPrefix ? `${options.subjectPrefix} · ` : '') +
    t('Work Order {value0} · {value1}', {
      value0: data.wo.reference,
      value1: data.wo.summary,
    })

  const text = [
    t('WORK ORDER'),
    `${data.wo.reference} · ${data.wo.summary}`,
    ``,
    t('Status: {value0}', { value0: systemEnumLabel(ctx.defaultLocale, data.wo.status) }),
    t('Priority: {value0}', { value0: systemEnumLabel(ctx.defaultLocale, data.wo.priority) }),
    t('Equipment: {value0}', { value0: equipmentLine }),
    t('Assignee: {value0}', { value0: assigneeName }),
    t('Reported by: {value0}', { value0: reporterName }),
    t('Opened: {value0}', {
      value0: formatDateTime(new Date(data.wo.openedAt), ctx.timezone, ctx.defaultLocale),
    }),
    data.wo.closedAt
      ? t('Closed: {value0}', {
          value0: formatDateTime(new Date(data.wo.closedAt), ctx.timezone, ctx.defaultLocale),
        })
      : '',
    data.wo.cost
      ? t('Cost: {value0}', { value0: `$${Number(data.wo.cost).toLocaleString(intlTag)}` })
      : '',
    ``,
    options?.messageOverride ? `${t('Note: {value0}', { value0: options.messageOverride })}\n` : '',
    t('Description:'),
    data.wo.description ?? t('(none)'),
    ``,
    t('Action taken:'),
    data.wo.actionTaken ?? t('(none)'),
  ]
    .filter((s) => s !== '')
    .join('\n')

  const html = `
    <div style="font-family:system-ui,Segoe UI,Arial,sans-serif;color:#0f172a;max-width:720px;">
      <h2 style="margin:0 0 4px;font-size:18px;">${escapeHtml(data.wo.summary)}</h2>
      <div style="color:#64748b;font-size:13px;margin-bottom:12px;">
        <span style="font-family:monospace">${escapeHtml(data.wo.reference)}</span> ·
        ${t('priority {value0}', { value0: escapeHtml(systemEnumLabel(ctx.defaultLocale, data.wo.priority)) })} ·
        ${t('status {value0}', { value0: escapeHtml(systemEnumLabel(ctx.defaultLocale, data.wo.status)) })}
        ${data.wo.closedAt ? ` · ${t('closed {value0}', { value0: escapeHtml(formatDateTime(new Date(data.wo.closedAt), ctx.timezone, ctx.defaultLocale)) })}` : ''}
      </div>
      ${
        options?.messageOverride
          ? `<div style="border-left:3px solid #1971c2;padding:8px 12px;background:#e7f5ff;margin-bottom:12px;font-size:13px;">${escapeHtml(options.messageOverride)}</div>`
          : ''
      }
      <table style="border-collapse:collapse;font-size:13px;margin-bottom:12px;">
        <tr><td style="padding:4px 12px 4px 0;color:#64748b;">${t('Equipment')}</td>
            <td style="padding:4px 0;">${escapeHtml(equipmentLine)}</td></tr>
        <tr><td style="padding:4px 12px 4px 0;color:#64748b;">${t('Assignee')}</td>
            <td style="padding:4px 0;">${escapeHtml(assigneeName)}</td></tr>
        <tr><td style="padding:4px 12px 4px 0;color:#64748b;">${t('Reported by')}</td>
            <td style="padding:4px 0;">${escapeHtml(reporterName)}</td></tr>
        <tr><td style="padding:4px 12px 4px 0;color:#64748b;">${t('Opened')}</td>
            <td style="padding:4px 0;">${escapeHtml(formatDateTime(new Date(data.wo.openedAt), ctx.timezone, ctx.defaultLocale))}</td></tr>
        ${
          data.wo.cost
            ? `<tr><td style="padding:4px 12px 4px 0;color:#64748b;">${t('Cost')}</td>
                 <td style="padding:4px 0;">$${escapeHtml(Number(data.wo.cost).toLocaleString(intlTag))}</td></tr>`
            : ''
        }
      </table>
      <h3 style="margin:18px 0 4px;font-size:14px;">${t('Description')}</h3>
      <div style="font-size:13px;white-space:pre-wrap;margin-bottom:12px;">${escapeHtml(data.wo.description ?? t('(none)'))}</div>
      <h3 style="margin:18px 0 4px;font-size:14px;">${t('Action taken')}</h3>
      <div style="font-size:13px;white-space:pre-wrap;margin-bottom:12px;">${escapeHtml(data.wo.actionTaken ?? t('(none)'))}</div>
    </div>
  `

  const { enqueueEmail } = await import('@beaconhs/jobs')
  await enqueueEmail({
    to,
    subject,
    html,
    text,
    ...(await actingUserEmailIdentity(ctx)),
    meta: {
      tenantId: ctx.tenantId,
      category: 'equipment_work_order_send',
      userId: ctx.userId,
      subjectType: 'equipment_work_order',
      subjectId: workOrderId,
    },
  })

  await recordAudit(ctx, {
    entityType: 'equipment_work_order',
    entityId: workOrderId,
    action: 'export',
    summary: t('Emailed work order to {value0} {value1}', {
      value0: to.length,
      value1: t(to.length === 1 ? 'recipient' : 'recipients'),
    }),
    metadata: { recipients: primary, cc, deliveredTo: to, channel: 'email' },
  })
  return { recipientCount: to.length }
}

function escapeHtml(s: string | null | undefined): string {
  if (s == null) return ''
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}
