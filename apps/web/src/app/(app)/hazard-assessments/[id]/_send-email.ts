// Server-only helper to email a hazard assessment recap.
//
// The parent server action collects form values; this helper resolves
// recipients + composes html/text and dispatches via `sendEmail`. The
// audit row + email_log row both end up linked back to the assessment.

import { assertRecordEmailAllowed } from '@/lib/record-email-limit'
import { and, asc, eq, inArray, isNull } from 'drizzle-orm'
import {
  hazidAssessmentHazards,
  hazidAssessmentPPE,
  hazidAssessmentSignatures,
  hazidAssessmentTasks,
  hazidAssessmentTypes,
  hazidAssessments,
  hazidHazards,
  hazidTasks,
  orgUnits,
  people,
} from '@beaconhs/db/schema'
import type { RequestContext } from '@beaconhs/tenant'
import { createSystemTranslator } from '@beaconhs/i18n/messages'
import { htmlToText, sanitizeDocumentHtml } from '@beaconhs/forms-core'
import { recordAudit } from '@/lib/audit'
import { actingUserEmailIdentity } from '@/lib/email-sender'
import { createHazidFlowAdapter } from '@/lib/flows/adapters/hazid'
import { buildSubjectPdfJob } from '@/lib/flows/pdf-document'
import { getModuleDefaultTemplate } from '@/lib/pdf-templates'
import { formatDateTime } from '@/lib/datetime'

export async function sendHazidEmail(
  ctx: RequestContext,
  assessmentId: string,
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
        a: hazidAssessments,
        type: hazidAssessmentTypes,
        site: orgUnits,
        supervisor: people,
      })
      .from(hazidAssessments)
      .leftJoin(
        hazidAssessmentTypes,
        eq(hazidAssessmentTypes.id, hazidAssessments.assessmentTypeId),
      )
      .leftJoin(orgUnits, eq(orgUnits.id, hazidAssessments.siteOrgUnitId))
      .leftJoin(people, eq(people.id, hazidAssessments.supervisorPersonId))
      .where(and(eq(hazidAssessments.id, assessmentId), isNull(hazidAssessments.deletedAt)))
      .limit(1)
    if (!row) return null

    const tasks = await tx
      .select({ row: hazidAssessmentTasks, task: hazidTasks })
      .from(hazidAssessmentTasks)
      .leftJoin(hazidTasks, eq(hazidTasks.id, hazidAssessmentTasks.taskId))
      .where(eq(hazidAssessmentTasks.assessmentId, assessmentId))
      .orderBy(asc(hazidAssessmentTasks.entityOrder))
    const taskHazardIds = [...new Set(tasks.flatMap((t) => t.row.hazardIds))]
    const taskHazards =
      taskHazardIds.length > 0
        ? await tx
            .select({ id: hazidHazards.id, name: hazidHazards.name })
            .from(hazidHazards)
            .where(inArray(hazidHazards.id, taskHazardIds))
        : []
    const hazards = await tx
      .select({ row: hazidAssessmentHazards, library: hazidHazards })
      .from(hazidAssessmentHazards)
      .leftJoin(hazidHazards, eq(hazidHazards.id, hazidAssessmentHazards.hazardId))
      .where(eq(hazidAssessmentHazards.assessmentId, assessmentId))
      .orderBy(asc(hazidAssessmentHazards.entityOrder))
    const ppe = await tx
      .select()
      .from(hazidAssessmentPPE)
      .where(eq(hazidAssessmentPPE.assessmentId, assessmentId))
    const signatures = await tx
      .select({ row: hazidAssessmentSignatures, person: people })
      .from(hazidAssessmentSignatures)
      .leftJoin(people, eq(people.id, hazidAssessmentSignatures.personId))
      .where(
        and(
          eq(hazidAssessmentSignatures.assessmentId, assessmentId),
          eq(hazidAssessmentSignatures.revision, row.a.signingRevision),
        ),
      )

    return { ...row, tasks, taskHazards, hazards, ppe, signatures }
  })
  if (!data) return null

  // Explicit recipients only — no silent blast to every active tenant user.
  // The email queue carries no Cc header (EmailJobData transports only `to`),
  // so Cc addresses are delivered as additional recipients rather than dropped.
  const to = Array.from(
    new Set([...(options?.recipients ?? []), ...(options?.cc ?? [])].filter((s) => /@/.test(s))),
  )
  if (to.length === 0) return null
  await assertRecordEmailAllowed(ctx, to)

  const t = createSystemTranslator(ctx.defaultLocale)
  const supervisorName = data.supervisor
    ? `${data.supervisor.firstName} ${data.supervisor.lastName}`
    : '—'
  const subject =
    (options?.subjectPrefix ? `${options.subjectPrefix} · ` : '') +
    t('Hazard Assessment {value0}', { value0: data.a.reference }) +
    (data.type ? ` · ${data.type.name}` : '')
  const style = data.type?.style ?? 'task_based'
  const showJobScope = style === 'hazard_based'
  const showTasks = style === 'task_based'
  const showHazards = style === 'hazard_based'
  const showPPE = data.type?.hasPPE ?? true
  const taskHazardLookup = new Map(data.taskHazards.map((h) => [h.id, h.name]))
  const taskSummary = data.tasks.map((task) => {
    const name = task.task?.name ?? task.row.description ?? '—'
    const hazards = task.row.hazardIds
      .map((id) => taskHazardLookup.get(id))
      .filter((hazard): hazard is string => Boolean(hazard))
      .join(', ')
    return `  - ${name}${hazards ? `\n      ${t('Hazards: {value0}', { value0: hazards })}` : ''}${task.row.controls ? `\n      ${t('Controls: {value0}', { value0: task.row.controls })}` : ''}`
  })
  const hazardSummary = data.hazards.map((h) => {
    const name = h.library?.name ?? h.row.name ?? '—'
    if (!h.row.applicable) return `  - ${name} (${t('N/A')})`
    const controls = [h.row.standardControls, h.row.specificControls].filter(Boolean).join(' / ')
    return `  - ${name}${controls ? `\n      ${t('Controls: {value0}', { value0: controls })}` : ''}`
  })
  const ppeRequired = data.ppe.filter((p) => p.answer === 'yes')

  const text = [
    t('HAZARD ASSESSMENT'),
    `${data.a.reference}${data.type ? ` · ${data.type.name}` : ''}`,
    ``,
    t('Occurred: {value0}', {
      value0: formatDateTime(data.a.occurredAt, ctx.timezone, ctx.defaultLocale),
    }),
    t('Location: {value0}', { value0: data.site?.name ?? '—' }),
    t('Specific location: {value0}', { value0: data.a.locationOnSite ?? '—' }),
    t('Supervisor: {value0}', { value0: supervisorName }),
    ...(showJobScope
      ? [t('Job scope: {value0}', { value0: htmlToText(data.a.jobScope) || '—' })]
      : []),
    t('Status: {value0}', { value0: t(data.a.locked ? 'locked / completed' : 'in progress') }),
    ``,
    options?.messageOverride ? `${t('Note: {value0}', { value0: options.messageOverride })}\n` : '',
    ...(showTasks
      ? [t('Tasks ({value0}):', { value0: data.tasks.length }), ...taskSummary, ``]
      : []),
    ...(showHazards
      ? [t('Hazards ({value0}):', { value0: data.hazards.length }), ...hazardSummary, ``]
      : []),
    ...(showPPE ? [t('PPE required:'), ...ppeRequired.map((p) => `  - ${p.name}`), ``] : []),
    t('Signatures ({value0}):', { value0: data.signatures.length }),
    ...data.signatures.map((s) => {
      const name = s.person
        ? `${s.person.firstName} ${s.person.lastName}`
        : (s.row.externalName ?? t('Unknown'))
      return `  - ${name}${s.row.signedAt ? ` (${t('signed {value0}', { value0: formatDateTime(s.row.signedAt, ctx.timezone, ctx.defaultLocale) })})` : ` (${t('not signed')})`}`
    }),
  ]
    .filter((s) => s !== '')
    .join('\n')

  const jobScopeHtml = showJobScope
    ? `<tr><td style="padding:4px 12px 4px 0;color:#64748b;vertical-align:top;">${t('Job scope')}</td>
            <td style="padding:4px 0;">${data.a.jobScope ? sanitizeDocumentHtml(data.a.jobScope) : '—'}</td></tr>`
    : ''
  const tasksHtml = showTasks
    ? `<h3 style="margin:18px 0 4px;font-size:14px;">${t('Tasks ({value0})', { value0: data.tasks.length })}</h3>
      ${
        data.tasks.length === 0
          ? `<div style="font-size:13px;color:#64748b;">${t('None recorded.')}</div>`
          : `<ul style="font-size:13px;margin:0 0 12px 18px;padding:0;">${data.tasks
              .map((task) => {
                const name = task.task?.name ?? task.row.description ?? '—'
                const hazards = task.row.hazardIds
                  .map((id) => taskHazardLookup.get(id))
                  .filter((hazard): hazard is string => Boolean(hazard))
                  .join(', ')
                return `<li><strong>${escapeHtml(name)}</strong>${hazards ? `<br/><span style="color:#64748b">${t('Hazards: {value0}', { value0: escapeHtml(hazards) })}</span>` : ''}${task.row.controls ? `<br/><span style="color:#64748b">${t('Controls: {value0}', { value0: escapeHtml(task.row.controls) })}</span>` : ''}</li>`
              })
              .join('')}</ul>`
      }`
    : ''
  const hazardsHtml = showHazards
    ? `<h3 style="margin:18px 0 4px;font-size:14px;">${t('Hazards ({value0})', { value0: data.hazards.length })}</h3>
      ${
        data.hazards.length === 0
          ? `<div style="font-size:13px;color:#64748b;">${t('None recorded.')}</div>`
          : `<ul style="font-size:13px;margin:0 0 12px 18px;padding:0;">${data.hazards
              .map((h) => {
                const name = escapeHtml(h.library?.name ?? h.row.name ?? '—')
                if (!h.row.applicable)
                  return `<li><strong>${name}</strong> <span style="color:#94a3b8">(${t('N/A')})</span></li>`
                const controls = [h.row.standardControls, h.row.specificControls]
                  .filter(Boolean)
                  .join(' / ')
                return `<li><strong>${name}</strong>${controls ? `<br/><span style="color:#64748b">${t('Controls: {value0}', { value0: escapeHtml(controls) })}</span>` : ''}</li>`
              })
              .join('')}</ul>`
      }`
    : ''
  const ppeHtml = showPPE
    ? `<h3 style="margin:18px 0 4px;font-size:14px;">${t('PPE')}</h3>
      ${
        ppeRequired.length === 0
          ? `<div style="font-size:13px;color:#64748b;">${t('None required.')}</div>`
          : `<ul style="font-size:13px;margin:0 0 12px 18px;padding:0;">${ppeRequired
              .map((p) => `<li>${escapeHtml(p.name)}</li>`)
              .join('')}</ul>`
      }`
    : ''

  const html = `
    <div style="font-family:system-ui,Segoe UI,Arial,sans-serif;color:#0f172a;max-width:720px;">
      <h2 style="margin:0 0 4px;font-size:18px;">${t('Hazard Assessment {value0}', { value0: escapeHtml(data.a.reference) })}</h2>
      <div style="color:#64748b;font-size:13px;margin-bottom:12px;">
        ${data.type ? escapeHtml(data.type.name) + ' · ' : ''}
        ${escapeHtml(formatDateTime(data.a.occurredAt, ctx.timezone, ctx.defaultLocale))} ·
        ${t(data.a.locked ? 'locked / completed' : 'in progress')}
      </div>
      ${
        options?.messageOverride
          ? `<div style="border-left:3px solid #1971c2;padding:8px 12px;background:#e7f5ff;margin-bottom:12px;font-size:13px;">${escapeHtml(options.messageOverride)}</div>`
          : ''
      }
      <table style="border-collapse:collapse;font-size:13px;margin-bottom:12px;">
        <tr><td style="padding:4px 12px 4px 0;color:#64748b;">${t('Location')}</td>
            <td style="padding:4px 0;">${escapeHtml(data.site?.name ?? '—')}</td></tr>
        <tr><td style="padding:4px 12px 4px 0;color:#64748b;">${t('Specific location')}</td>
            <td style="padding:4px 0;">${escapeHtml(data.a.locationOnSite ?? '—')}</td></tr>
        <tr><td style="padding:4px 12px 4px 0;color:#64748b;">${t('Supervisor')}</td>
            <td style="padding:4px 0;">${escapeHtml(supervisorName)}</td></tr>
        ${jobScopeHtml}
      </table>
      ${tasksHtml}
      ${hazardsHtml}
      ${ppeHtml}
      <h3 style="margin:18px 0 4px;font-size:14px;">${t('Signatures ({value0})', { value0: data.signatures.length })}</h3>
      ${
        data.signatures.length === 0
          ? `<div style="font-size:13px;color:#64748b;">${t('None captured.')}</div>`
          : `<ul style="font-size:13px;margin:0 0 12px 18px;padding:0;">${data.signatures
              .map((s) => {
                const name = s.person
                  ? `${escapeHtml(s.person.firstName)} ${escapeHtml(s.person.lastName)}`
                  : escapeHtml(s.row.externalName ?? t('Unknown'))
                return `<li>${name}${s.row.signedAt ? ` (${t('signed {value0}', { value0: escapeHtml(formatDateTime(s.row.signedAt, ctx.timezone, ctx.defaultLocale)) })})` : ` (${t('not signed')})`}</li>`
              })
              .join('')}</ul>`
      }
    </div>
  `

  // Enqueue via BullMQ so the worker captures email_log + retries on
  // failure. The worker stamps meta.tenantId + meta.category onto the
  // email_log row so this send is queryable from /admin/email-log.
  const { enqueuePdfEmail } = await import('@beaconhs/jobs')
  const adapter = createHazidFlowAdapter(ctx, assessmentId)
  const pdf = await buildSubjectPdfJob(adapter, await adapter.loadValues(), {
    tenantId: ctx.tenantId,
    template: await getModuleDefaultTemplate(ctx, 'hazid'),
    filename: `${data.a.reference}.pdf`,
  })
  await enqueuePdfEmail(pdf, {
    to,
    subject,
    html,
    text,
    filename: `${data.a.reference}.pdf`,
    tenantId: ctx.tenantId,
    category: 'hazid_assessment_send',
    subjectType: 'hazid_assessment',
    subjectId: assessmentId,
    deliverAsSingleMessage: true,
    ...(await actingUserEmailIdentity(ctx)),
  })

  await recordAudit(ctx, {
    entityType: 'hazid_assessment',
    entityId: assessmentId,
    action: 'export',
    summary: t('Emailed hazard assessment to {value0} {value1}', {
      value0: to.length,
      value1: t(to.length === 1 ? 'recipient' : 'recipients'),
    }),
    after: { recipientCount: to.length, recipients: to },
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
