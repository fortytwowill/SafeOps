// Worker-side execution of a monitored response's `session_overdue` Flow.
//
// When a monitored session goes overdue, the scan first tries the template's
// session_overdue Flow (its notify_role / send_email escalation actions). If a
// flow handled it, the caller skips the built-in default alert; otherwise the
// default (safety managers + admins) fires. Worker-safe: uses the PURE
// `planAutomation` from forms-core + db + jobs queues only — the web-side
// `executeFlowPlan` (which spawns CAPAs/incidents via web primitives) can't run
// here, so only the escalation-relevant actions are executed. Fully guarded.

import { and, eq } from 'drizzle-orm'
import { createHash } from 'node:crypto'
import type { Database } from '@beaconhs/db'
import { planAutomation, type EmailTarget } from '@beaconhs/forms-core'
import { formAutomations, roleAssignments, roles, tenantUsers, users } from '@beaconhs/db/schema'
import {
  enqueueEmail,
  enqueueNotification,
  normalizeNotifyJobData,
  type EnqueueEmailData,
  type NotifyJobData,
} from '@beaconhs/jobs'
import { MAX_TYPED_RECIPIENTS, typedRecipientsAllowed } from '@beaconhs/jobs/rate-limit'
import { tenantDefaultLocale } from '@beaconhs/tenant/recipient-locale'
import { renderEmail } from '@beaconhs/email-render'
import {
  isValidEmailAddress,
  normalizeEmailDeliveryInput,
} from '@beaconhs/email-render/delivery-input'
import { translateSystemCopy } from '@beaconhs/i18n/messages'
import { appBaseUrl } from './app-base-url'

export function interpolate(tpl: string, values: Record<string, unknown>): string {
  return tpl.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_m, k: string) => {
    const v = values[k]
    return v == null ? '' : String(v)
  })
}

/** An interpolated flow message, cut to the notification title limit. */
export function notificationTitle(message: string, values: Record<string, unknown>): string {
  return interpolate(message, values).slice(0, 500)
}

export async function roleUserIds(tx: Database, tenantId: string, roleKey: string) {
  if (!roleKey) return [] as { userId: string; email: string | null }[]
  return tx
    .select({ userId: tenantUsers.userId, email: users.email })
    .from(tenantUsers)
    .innerJoin(roleAssignments, eq(roleAssignments.tenantUserId, tenantUsers.id))
    .innerJoin(roles, eq(roles.id, roleAssignments.roleId))
    .innerJoin(users, eq(users.id, tenantUsers.userId))
    .where(
      and(
        eq(tenantUsers.tenantId, tenantId),
        eq(tenantUsers.status, 'active'),
        eq(roles.key, roleKey),
      ),
    )
}

export async function resolveEmails(
  tx: Database,
  tenantId: string,
  targets: EmailTarget[],
  submitterEmail: string | null,
  values: Record<string, unknown>,
): Promise<string[]> {
  const out = new Set<string>()
  const typed = new Set<string>()
  let invalid = 0
  // A literal or field value may hold a comma/semicolon/space-separated list.
  const add = (value: string, max = Infinity, into = out) => {
    let taken = 0
    for (const address of value.split(/[,;\s]+/)) {
      if (!isValidEmailAddress(address)) {
        if (address) invalid += 1
      } else if (taken < max) {
        into.add(address)
        taken += 1
      } else {
        console.warn(`[flow_email] tenant ${tenantId}: field recipients cut to ${max}`)
        break
      }
    }
  }
  for (const t of targets) {
    if (t.type === 'literal') {
      add(t.email)
    } else if (t.type === 'submitter') {
      if (submitterEmail) add(submitterEmail)
    } else if (t.type === 'role') {
      for (const u of await roleUserIds(tx, tenantId, t.role)) if (u.email) add(u.email)
    } else if (t.type === 'field') {
      const v = values[t.field]
      // The person filling in the record types this. Unbounded, it could push a
      // message over the enqueue limit and silence the configured recipients.
      if (typeof v === 'string') add(v, MAX_TYPED_RECIPIENTS, typed)
    }
  }
  for (const address of out) typed.delete(address)
  if (typed.size > 0) {
    if (await typedRecipientsAllowed(tenantId, submitterEmail, typed.size)) {
      for (const address of typed) out.add(address)
    } else {
      console.warn(`[flow_email] tenant ${tenantId}: typed recipients left out, hourly limit`)
    }
  }
  if (invalid > 0) {
    console.warn(`[flow_email] tenant ${tenantId}: dropped ${invalid} invalid recipient(s)`)
  }
  return Array.from(out)
}

/**
 * Run the template's `session_overdue` Flow escalation actions for an overdue
 * monitored response. Returns true if any action ran (caller skips the default
 * alert). Database and queue failures throw so the caller's status transaction
 * rolls back; deterministic job ids make a partial publication safe to retry. A
 * flow or action whose own content can never be sent is logged and skipped, so
 * it neither blocks the other flows nor repeats their sends on every scan.
 */
export async function runSessionOverdueFlows(args: {
  tx: Database
  tenantId: string
  responseId: string
  templateId: string
  data: Record<string, unknown>
  submitterEmail: string | null
}): Promise<boolean> {
  const { tx, tenantId, responseId, templateId, data, submitterEmail } = args
  let ran = false
  const flows = await tx
    .select({ id: formAutomations.id, graph: formAutomations.graph })
    .from(formAutomations)
    .where(
      and(
        eq(formAutomations.tenantId, tenantId),
        eq(formAutomations.templateId, templateId),
        eq(formAutomations.enabled, true),
      ),
    )
  for (const flow of flows) {
    const skip = (reason: unknown) =>
      console.warn(
        `[session_overdue] tenant ${tenantId} response ${responseId} flow ${flow.id}: skipped — ${reason instanceof Error ? reason.message : reason}`,
      )
    let plan: ReturnType<typeof planAutomation>
    try {
      plan = planAutomation(flow.graph, 'session_overdue', {
        values: data,
        rows: {},
        entities: {},
      })
    } catch (error) {
      skip(error)
      continue
    }
    if (plan.gates.length > 0) {
      skip('Session-overdue flows cannot enter a human approval gate')
      continue
    }
    for (const [index, action] of plan.actions.entries()) {
      const suffix = createHash('sha256')
        .update(`${responseId}\0${flow.id}\0${index}`)
        .digest('hex')
      if (action.action === 'notify_role') {
        const recipients = await roleUserIds(tx, tenantId, action.role)
        const userIds = recipients.map((r: { userId: string }) => r.userId)
        if (userIds.length === 0) continue
        let notification: NotifyJobData
        try {
          notification = normalizeNotifyJobData({
            tenantId,
            userIds,
            category: 'monitored_session',
            type: 'monitored_session.overdue',
            title: notificationTitle(action.message, data) || 'Monitored session check-in overdue',
            i18n: action.message
              ? undefined
              : { title: { source: 'Monitored session check-in overdue' } },
            linkPath: `/apps/responses/${responseId}`,
            isCritical: true,
            channels: action.channel === 'email' ? ['in_app', 'email'] : ['in_app'],
          })
        } catch (error) {
          skip(error)
          continue
        }
        await enqueueNotification(notification, { jobId: `session-overdue-notify|${suffix}` })
        ran = true
      } else if (action.action === 'send_email') {
        const to = await resolveEmails(tx, tenantId, action.to, submitterEmail, data)
        if (to.length === 0) continue
        const locale = await tenantDefaultLocale(tx, tenantId)
        const compose = (content: Parameters<typeof renderEmail>[0], values = {}) => {
          const rendered = renderEmail(content, values)
          const email: EnqueueEmailData = {
            to,
            subject: rendered.subject,
            text: rendered.text,
            html: rendered.html,
            meta: {
              tenantId,
              category: 'monitored_session',
              subjectType: 'form_response',
              subjectId: responseId,
            },
            // Worker mail has always fanned out; only an explicit shared
            // opt-out (individualCopies false) joins everyone on one message.
            deliverAsSingleMessage: action.individualCopies === false,
          }
          normalizeEmailDeliveryInput(email)
          return email
        }
        let email: EnqueueEmailData
        try {
          try {
            email = compose(
              {
                mode: 'inline',
                subject: action.subject || 'Monitored session check-in overdue',
                bodyTemplate: action.bodyTemplate ?? '',
                locale,
              },
              data,
            )
          } catch (error) {
            // Record content is typed by the monitored person and must not be
            // able to silence the alert: send the fixed default instead.
            console.warn(
              `[session_overdue] tenant ${tenantId} response ${responseId} flow ${flow.id}: default email sent — ${error instanceof Error ? error.message : error}`,
            )
            const title = translateSystemCopy(locale, 'Monitored session check-in overdue')
            email = compose({
              mode: 'inline',
              subject: title,
              bodyTemplate: title,
              locale,
              cta: {
                label: translateSystemCopy(locale, 'Open in app'),
                url: `${appBaseUrl()}/apps/responses/${responseId}`,
              },
            })
          }
        } catch (error) {
          skip(error)
          continue
        }
        await enqueueEmail(email, { jobId: `session-overdue-email|${suffix}` })
        ran = true
      } else {
        skip(
          `${action.action} is not supported for a session-overdue worker flow; use notify_role or send_email`,
        )
      }
    }
  }
  return ran
}
