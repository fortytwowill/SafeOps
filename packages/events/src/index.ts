// Domain event dispatcher.
//
// The single API that domain code (server actions, scheduled workers) calls
// when something happens. It resolves the audience for an event and enqueues
// the in-app/push notification. Module email delivery belongs to Flows so it
// remains tenant-configurable and cannot be sent twice.
//
// Importable from both `apps/web` (server actions) and `apps/worker`
// (scheduled scans).
//
// Request mutations write notification/integration effects to the canonical
// domain-event outbox in the same transaction. This module publishes those
// effects only from retryable worker paths with deterministic queue job IDs.

import { and, eq, inArray, isNull } from 'drizzle-orm'
import { createHash } from 'node:crypto'
import {
  activePeopleWhere,
  activeTenantUsersWhere,
  db as defaultDb,
  withTenant,
  type Database,
} from '@beaconhs/db'
import { enqueueEmail, enqueueNotification, type NotifyJobData } from '@beaconhs/jobs'
import { isNotificationCategoryEnabled, resolveNotificationAudienceUserIds } from './recipients'
import { complianceRollupEmailHtml, maintenanceRollupEmailHtml } from './email-html'
import {
  hazidAssessments,
  hazidAssessmentSignatures,
  complianceDispatches,
  complianceObligations,
  correctiveActions,
  incidents,
  people,
  tenantUsers,
  users,
  type DomainNotificationEvent,
} from '@beaconhs/db/schema'

// --- Public context type --------------------------------------------------

/**
 * Minimal subset of RequestContext the dispatcher needs.
 * Web app passes its `RequestContext`; worker passes a synthesised one.
 *
 * `tenantId` is typed nullable to be assignment-compatible with the web
 * RequestContext (which is null on /admin / pre-tenant-selection pages). Each
 * emit function short-circuits if it sees null at runtime.
 */
export type EventCtx = {
  tenantId: string | null
  userId: string
  membership?: { id: string; displayName?: string | null } | null
  db: <T>(fn: (tx: Database) => Promise<T>) => Promise<T>
}

/** Build a worker-side EventCtx. Its queries see the rows of `tenantId` only. */
export function workerEventCtx(tenantId: string, userId = 'system'): EventCtx {
  return {
    tenantId,
    userId,
    membership: null,
    db: (fn) => withTenant(defaultDb, tenantId, fn),
  }
}

// --- App URL helper -------------------------------------------------------

function appUrl(linkPath: string): string {
  // Same resolution order as the apps/web + apps/worker app-base-url helpers.
  const base = (
    process.env.PUBLIC_APP_URL ??
    process.env.NEXT_PUBLIC_APP_URL ??
    process.env.APP_URL ??
    ''
  ).replace(/\/$/, '')
  return `${base}${linkPath}`
}

// --- Audience resolver ----------------------------------------------------

// Built-in audience when a tenant hasn't customised a category in
// /admin/notifications. Exported so the admin UI can pre-fill the role pickers
// with the same defaults the dispatcher falls back to.
// Only NATIVE, guaranteed-to-exist sources get a built-in category: the
// incidents module, corrective actions, and the compliance engine. Builder apps
// (timed check-ins and any other monitored app) route their alerts through Flows —
// they're per-tenant + dynamic, so they must NOT have hardcoded categories here.
export { DEFAULT_ROLES_BY_CATEGORY } from './recipients'

/**
 * Resolve the audience (user ids) for an event in a tenant, honouring the
 * tenant's /admin/notifications configuration (tenant_notification_settings).
 *
 * `extra` user ids (reporter, assignee, …) are merged in unless muted.
 */
async function resolveAudience(
  ctx: EventCtx,
  tenantId: string,
  category: string,
  extra: (string | null | undefined)[] = [],
  record?: { prefix: string; siteId: string | null },
): Promise<string[]> {
  return ctx.db((tx) =>
    resolveNotificationAudienceUserIds(
      tx,
      tenantId,
      category,
      extra.filter((userId): userId is string => Boolean(userId)),
      record,
    ),
  )
}

async function tenantUserToUserId(
  ctx: EventCtx,
  tenantId: string,
  tenantUserId: string,
): Promise<string | null> {
  return ctx.db(async (tx) => {
    const [row] = await tx
      .select({ userId: tenantUsers.userId })
      .from(tenantUsers)
      .where(and(eq(tenantUsers.tenantId, tenantId), eq(tenantUsers.id, tenantUserId)))
      .limit(1)
    return row?.userId ?? null
  })
}

async function tenantUserDisplayName(
  ctx: EventCtx,
  tenantId: string,
  tenantUserId: string,
): Promise<string | null> {
  return ctx.db(async (tx) => {
    const [row] = await tx
      .select({ displayName: tenantUsers.displayName, name: users.name })
      .from(tenantUsers)
      .leftJoin(users, eq(users.id, tenantUsers.userId))
      .where(and(eq(tenantUsers.tenantId, tenantId), eq(tenantUsers.id, tenantUserId)))
      .limit(1)
    return row?.name ?? row?.displayName ?? null
  })
}

async function emailsForUserIds(
  ctx: EventCtx,
  tenantId: string,
  userIds: string[],
): Promise<string[]> {
  if (userIds.length === 0) return []
  return ctx.db(async (tx) => {
    const rows = await tx
      .select({ email: users.email })
      .from(tenantUsers)
      .innerJoin(users, eq(users.id, tenantUsers.userId))
      .where(
        and(
          eq(tenantUsers.tenantId, tenantId),
          eq(tenantUsers.status, 'active'),
          inArray(tenantUsers.userId, userIds),
        ),
      )
    return rows.map((r) => r.email)
  })
}

function stableJobId(prefix: string, key: string): string {
  return `${prefix}|${createHash('sha256').update(key).digest('hex')}`
}

/** Deliver the notification side of one durable domain-event outbox row. */
export async function deliverDomainNotification(
  tenantId: string,
  sourceEventId: string,
  event: DomainNotificationEvent,
): Promise<void> {
  const ctx = workerEventCtx(tenantId)
  switch (event.kind) {
    case 'hazid_signature_requested': {
      const [target] = await ctx.db((tx) =>
        tx
          .select({
            userId: people.userId,
            reference: hazidAssessments.reference,
            location: hazidAssessments.locationOnSite,
            expiresAt: hazidAssessmentSignatures.requestExpiresAt,
          })
          .from(hazidAssessmentSignatures)
          .innerJoin(
            hazidAssessments,
            and(
              eq(hazidAssessments.tenantId, hazidAssessmentSignatures.tenantId),
              eq(hazidAssessments.id, hazidAssessmentSignatures.assessmentId),
              eq(hazidAssessments.signingRevision, hazidAssessmentSignatures.revision),
            ),
          )
          .innerJoin(
            people,
            and(
              eq(people.tenantId, hazidAssessmentSignatures.tenantId),
              eq(people.id, hazidAssessmentSignatures.personId),
            ),
          )
          .innerJoin(
            tenantUsers,
            and(eq(tenantUsers.tenantId, people.tenantId), eq(tenantUsers.userId, people.userId)),
          )
          .where(
            and(
              eq(hazidAssessmentSignatures.tenantId, tenantId),
              eq(hazidAssessmentSignatures.id, event.signatureId),
              eq(hazidAssessmentSignatures.assessmentId, event.assessmentId),
              eq(hazidAssessmentSignatures.requestId, event.requestId),
              isNull(hazidAssessmentSignatures.signatureAttachmentId),
              isNull(hazidAssessments.deletedAt),
              activePeopleWhere(),
              activeTenantUsersWhere(),
            ),
          )
          .limit(1),
      )
      if (!target?.userId || !target.expiresAt || target.expiresAt <= new Date()) return
      await enqueueNotification(
        {
          tenantId,
          userIds: [target.userId],
          category: 'hazid_signing',
          type: 'hazid.signature_requested',
          title: `Review and sign: ${target.reference}`,
          body: `Review the job hazards and sign your crew space.${target.location ? ` Location: ${target.location}.` : ''}`,
          i18n: {
            title: {
              source: 'Review and sign: {value0}',
              values: { value0: target.reference ?? '' },
            },
            body: target.location
              ? {
                  source: 'Review the job hazards and sign your crew space. Location: {value0}.',
                  values: { value0: target.location },
                }
              : { source: 'Review the job hazards and sign your crew space.' },
          },
          linkPath: `/hazard-assessments/sign/${event.signatureId}?tenantId=${tenantId}`,
          data: {
            assessmentId: event.assessmentId,
            signatureId: event.signatureId,
            requestId: event.requestId,
          },
          channels: ['in_app', 'push', 'email'],
          delivery: 'immediate',
        },
        { jobId: stableJobId('hazid-signature-request', event.requestId) },
      )
      return
    }

    case 'incident_reported': {
      const incident = await ctx.db(async (tx) => {
        const [row] = await tx
          .select()
          .from(incidents)
          .where(and(eq(incidents.tenantId, tenantId), eq(incidents.id, event.incidentId)))
          .limit(1)
        return row ?? null
      })
      if (!incident) return
      const reporter = incident.reportedByTenantUserId
        ? await tenantUserToUserId(ctx, tenantId, incident.reportedByTenantUserId)
        : null
      const audience = await resolveAudience(ctx, tenantId, 'incident', [reporter], {
        prefix: 'incidents',
        siteId: incident.siteOrgUnitId,
      })
      if (audience.length === 0) return
      const linkPath = `/incidents/${incident.id}`
      await enqueueNotification(
        {
          tenantId,
          userIds: audience,
          category: 'incident',
          type: 'incident.reported',
          title: `Incident reported: ${incident.reference}`,
          body: `${incident.title} (severity: ${incident.severity})`,
          i18n: {
            title: {
              source: 'Incident reported: {value0}',
              values: { value0: incident.reference ?? '' },
            },
            body: {
              source: '{value0} (severity: {value1})',
              values: { value0: incident.title, value1: { copy: incident.severity } },
            },
          },
          linkPath,
          data: { incidentId: incident.id, severity: incident.severity },
          isCritical: incident.severity === 'fatality',
          channels: ['in_app', 'push'],
        },
        { jobId: stableJobId('domain-notification', `${sourceEventId}\0incident`) },
      )
      return
    }
    case 'incident_status_changed': {
      const incident = await ctx.db(async (tx) => {
        const [row] = await tx
          .select()
          .from(incidents)
          .where(and(eq(incidents.tenantId, tenantId), eq(incidents.id, event.incidentId)))
          .limit(1)
        return row ?? null
      })
      if (!incident) return
      const reporter = incident.reportedByTenantUserId
        ? await tenantUserToUserId(ctx, tenantId, incident.reportedByTenantUserId)
        : null
      const investigator = incident.assignedInvestigatorTenantUserId
        ? await tenantUserToUserId(ctx, tenantId, incident.assignedInvestigatorTenantUserId)
        : null
      const audience = await resolveAudience(ctx, tenantId, 'incident', [reporter, investigator], {
        prefix: 'incidents',
        siteId: incident.siteOrgUnitId,
      })
      if (audience.length === 0) return
      await enqueueNotification(
        {
          tenantId,
          userIds: audience,
          category: 'incident',
          type: 'incident.status_changed',
          title: `Incident ${incident.reference} → ${event.toStatus.replace(/_/g, ' ')}`,
          body: incident.title,
          i18n: {
            title: {
              source: 'Incident {value0} → {value1}',
              values: {
                value0: incident.reference ?? '',
                value1: { copy: event.toStatus.replace(/_/g, ' ') },
              },
            },
          },
          linkPath: `/incidents/${incident.id}`,
          data: {
            incidentId: incident.id,
            fromStatus: event.fromStatus,
            toStatus: event.toStatus,
          },
        },
        { jobId: stableJobId('domain-notification', `${sourceEventId}\0incident-status`) },
      )
      return
    }
    case 'corrective_action_assigned': {
      const ca = await ctx.db(async (tx) => {
        const [row] = await tx
          .select()
          .from(correctiveActions)
          .where(
            and(eq(correctiveActions.tenantId, tenantId), eq(correctiveActions.id, event.caId)),
          )
          .limit(1)
        return row ?? null
      })
      if (!ca) return
      let assigneeUserId = event.assigneeUserId ?? null
      let assignerUserId = event.assignerUserId ?? null
      if (!assigneeUserId && ca.ownerTenantUserId) {
        assigneeUserId = await tenantUserToUserId(ctx, tenantId, ca.ownerTenantUserId)
      }
      if (ca.assignedByTenantUserId) {
        assignerUserId ??= await tenantUserToUserId(ctx, tenantId, ca.assignedByTenantUserId)
      }
      const audience = [...new Set([assigneeUserId, assignerUserId].filter(Boolean))] as string[]
      if (audience.length === 0) return
      const assigneeName = ca.ownerTenantUserId
        ? await tenantUserDisplayName(ctx, tenantId, ca.ownerTenantUserId)
        : null
      const assignerName = ca.assignedByTenantUserId
        ? await tenantUserDisplayName(ctx, tenantId, ca.assignedByTenantUserId)
        : null
      const assignment =
        assigneeName && assignerName
          ? `Assigned to ${assigneeName} by ${assignerName}. `
          : assigneeName
            ? `Assigned to ${assigneeName}. `
            : ''
      const i18nBody: NonNullable<NotifyJobData['i18n']>['body'] = assignment
        ? assignerName && ca.dueOn
          ? {
              source: 'Assigned to {value0} by {value1}. {value2} (due {value3})',
              values: {
                value0: assigneeName ?? '',
                value1: assignerName,
                value2: ca.title,
                value3: ca.dueOn,
              },
            }
          : assignerName
            ? {
                source: 'Assigned to {value0} by {value1}. {value2}',
                values: { value0: assigneeName ?? '', value1: assignerName, value2: ca.title },
              }
            : ca.dueOn
              ? {
                  source: 'Assigned to {value0}. {value1} (due {value2})',
                  values: { value0: assigneeName ?? '', value1: ca.title, value2: ca.dueOn },
                }
              : {
                  source: 'Assigned to {value0}. {value1}',
                  values: { value0: assigneeName ?? '', value1: ca.title },
                }
        : ca.dueOn
          ? { source: '{value0} (due {value1})', values: { value0: ca.title, value1: ca.dueOn } }
          : undefined
      const linkPath = `/corrective-actions/${ca.id}`
      await enqueueNotification(
        {
          tenantId,
          userIds: audience,
          category: 'ca',
          type: 'ca.assigned',
          title: `Corrective action assigned: ${ca.reference}`,
          body: `${assignment}${ca.title}${ca.dueOn ? ` (due ${ca.dueOn})` : ''}`,
          i18n: {
            title: {
              source: 'Corrective action assigned: {value0}',
              values: { value0: ca.reference ?? '' },
            },
            body: i18nBody,
          },
          linkPath,
          data: { caId: ca.id, dueOn: ca.dueOn, severity: ca.severity },
          isCritical: ca.severity === 'critical',
          channels: ['in_app', 'push'],
        },
        { jobId: stableJobId('domain-notification', `${sourceEventId}\0ca-assigned`) },
      )
      return
    }
    case 'corrective_action_completed': {
      const ca = await ctx.db(async (tx) => {
        const [row] = await tx
          .select()
          .from(correctiveActions)
          .where(
            and(eq(correctiveActions.tenantId, tenantId), eq(correctiveActions.id, event.caId)),
          )
          .limit(1)
        return row ?? null
      })
      if (!ca) return
      const assigner = ca.assignedByTenantUserId
        ? await tenantUserToUserId(ctx, tenantId, ca.assignedByTenantUserId)
        : null
      const owner = ca.ownerTenantUserId
        ? await tenantUserToUserId(ctx, tenantId, ca.ownerTenantUserId)
        : null
      const verifier = ca.verifiedByTenantUserId
        ? await tenantUserToUserId(ctx, tenantId, ca.verifiedByTenantUserId)
        : null
      const audience = await resolveAudience(ctx, tenantId, 'ca', [assigner, owner, verifier], {
        prefix: 'ca',
        siteId: ca.siteOrgUnitId,
      })
      if (audience.length === 0) return
      const linkPath = `/corrective-actions/${ca.id}`
      await enqueueNotification(
        {
          tenantId,
          userIds: audience,
          category: 'ca',
          type: 'ca.completed',
          title: `CA ${ca.reference}: ${ca.status.replace(/_/g, ' ')}`,
          body: ca.title,
          i18n: {
            title: {
              source: 'CA {value0}: {value1}',
              values: {
                value0: ca.reference ?? '',
                value1: { copy: ca.status.replace(/_/g, ' ') },
              },
            },
          },
          linkPath,
          data: { caId: ca.id, status: ca.status },
        },
        { jobId: stableJobId('domain-notification', `${sourceEventId}\0ca-completed`) },
      )
      return
    }
  }
}

// --- Compliance -----------------------------------------------------------

/** One state change of a single subject against an obligation. */
export type ComplianceTransitionEvent = {
  subjectKey: string
  personId: string | null
  // Direct login user to self-target when the subject is owned by a tenantUser
  // (e.g. a corrective action), bypassing the personId→people.userId bridge.
  userId?: string | null
  label: string
  to: import('@beaconhs/compliance').EvalStatus
  dueOn: string | null
}

/**
 * The unified detection emit: turns per-subject status transitions into
 * PERSON-TARGETED alerts. Each affected person hears about their own item; the
 * obligation's audience (safety managers/admins) gets a single rollup, not one
 * blast per subject. Fires only on the scan where the status actually changed,
 * so a still-overdue item doesn't re-spam every run.
 */
export async function emitComplianceTransitions(
  tenantId: string,
  obligationId: string,
  transitions: ComplianceTransitionEvent[],
  dispatchId: string,
  publishLeaseId: string,
  publicationTx?: Database,
): Promise<boolean> {
  // The compliance publisher supplies its existing transaction so all reads
  // share the obligation/dispatch locks held through queue publication. The
  // fallback keeps direct callers and focused tests backwards compatible.
  const ctx: EventCtx = publicationTx
    ? {
        tenantId,
        userId: 'system',
        membership: null,
        db: (run) => run(publicationTx),
      }
    : workerEventCtx(tenantId)
  const ob = await ctx.db(async (tx) => {
    const [o] = await tx
      .select({
        id: complianceObligations.id,
        title: complianceObligations.title,
        sourceModule: complianceObligations.sourceModule,
        targetRef: complianceObligations.targetRef,
      })
      .from(complianceObligations)
      .innerJoin(
        complianceDispatches,
        and(
          eq(complianceDispatches.tenantId, complianceObligations.tenantId),
          eq(complianceDispatches.obligationId, complianceObligations.id),
        ),
      )
      .where(
        and(
          eq(complianceObligations.tenantId, tenantId),
          eq(complianceObligations.id, obligationId),
          eq(complianceObligations.status, 'active'),
          isNull(complianceObligations.deletedAt),
          eq(complianceDispatches.tenantId, tenantId),
          eq(complianceDispatches.id, dispatchId),
          eq(complianceDispatches.obligationId, obligationId),
          eq(complianceDispatches.status, 'queued'),
          eq(complianceDispatches.publishLeaseId, publishLeaseId),
        ),
      )
      .limit(1)
    return o ?? null
  })
  if (!ob) return false

  const actionable = transitions.filter(
    (transition) =>
      transition.to === 'overdue' ||
      transition.to === 'expiring' ||
      (ob.sourceModule === 'form' && transition.to === 'pending'),
  )
  if (actionable.length === 0) return false
  const managerActionable = actionable.filter(
    (transition) => transition.to === 'overdue' || transition.to === 'expiring',
  )
  if (!(await ctx.db((tx) => isNotificationCategoryEnabled(tx, tenantId, 'compliance')))) {
    return false
  }

  const linkPath = `/compliance/obligations/${ob.id}`
  const url = appUrl(linkPath)
  const selfLinkPath =
    ob.sourceModule === 'form' && ob.targetRef?.formTemplateId
      ? `/apps/templates/${ob.targetRef.formTemplateId}/fill?obligationId=${ob.id}`
      : linkPath

  // Map the affected persons → their login user id, for self-targeting.
  const personIds = [...new Set(actionable.map((t) => t.personId).filter(Boolean))] as string[]
  const personUser = new Map<string, string>()
  if (personIds.length > 0) {
    const rows = await ctx.db((tx) =>
      tx
        .select({ id: people.id, userId: people.userId })
        .from(people)
        .where(and(eq(people.tenantId, tenantId), inArray(people.id, personIds))),
    )
    for (const r of rows) if (r.userId) personUser.set(r.id, r.userId)
  }

  // 1. Self-targeted alert to each affected person. Prefer an explicit login
  // user (record-owned subjects like CAs key on the owner's userId directly);
  // fall back to the person→user bridge for per_person obligations.
  for (const t of actionable) {
    const userId = t.userId ?? (t.personId ? personUser.get(t.personId) : null)
    if (!userId) continue
    const verb = t.to === 'overdue' ? 'is overdue' : t.to === 'pending' ? 'is ready' : 'is due soon'
    await enqueueNotification(
      {
        tenantId,
        userIds: [userId],
        category: 'compliance',
        type: `compliance.${t.to}`,
        title: `${ob.title} ${verb}`,
        body: t.dueOn ? `Due ${t.dueOn}.` : 'Action required.',
        i18n: {
          title: {
            source: '{value0} {value1}',
            values: { value0: ob.title, value1: { copy: verb } },
          },
          body: t.dueOn
            ? { source: 'Due {value0}.', values: { value0: t.dueOn } }
            : { source: 'Action required.' },
        },
        linkPath: selfLinkPath,
        data: { obligationId: ob.id, subjectKey: t.subjectKey, status: t.to, self: true },
      },
      { jobId: stableJobId('compliance-self', `${dispatchId}\0${t.subjectKey}\0${t.to}`) },
    )
  }

  // 2. Single rollup to the obligation's audience (managers/admins).
  const audience = await resolveAudience(ctx, tenantId, 'compliance', [])
  if (audience.length > 0 && managerActionable.length > 0) {
    const overdue = managerActionable.filter((t) => t.to === 'overdue').length
    const expiring = managerActionable.filter((t) => t.to === 'expiring').length
    const parts: string[] = []
    if (overdue) parts.push(`${overdue} newly overdue`)
    if (expiring) parts.push(`${expiring} newly due soon`)
    const body = `${parts.join(' · ')}.`
    const title = `${ob.title}: ${parts.join(' · ')}`
    await enqueueNotification(
      {
        tenantId,
        userIds: audience,
        category: 'compliance',
        type: 'compliance.rollup',
        title,
        body,
        i18n: {
          title:
            overdue && expiring
              ? {
                  source: '{value0}: {value1} {value2} · {value3} {value4}',
                  values: {
                    value0: ob.title,
                    value1: overdue,
                    value2: { copy: 'newly overdue' },
                    value3: expiring,
                    value4: { copy: 'newly due soon' },
                  },
                }
              : {
                  source: '{value0}: {value1} {value2}',
                  values: {
                    value0: ob.title,
                    value1: overdue || expiring,
                    value2: { copy: overdue ? 'newly overdue' : 'newly due soon' },
                  },
                },
          body:
            overdue && expiring
              ? {
                  source: 'Newly overdue: {value0} · Newly due soon: {value1}.',
                  values: { value0: overdue, value1: expiring },
                }
              : overdue
                ? { source: 'Newly overdue: {value0}.', values: { value0: overdue } }
                : { source: 'Newly due soon: {value0}.', values: { value0: expiring } },
        },
        linkPath,
        data: { obligationId: ob.id, overdue, expiring },
      },
      { jobId: stableJobId('compliance-rollup', dispatchId) },
    )
    const recipients = await emailsForUserIds(ctx, tenantId, audience)
    if (recipients.length > 0) {
      await enqueueEmail(
        {
          to: recipients,
          subject: title,
          html: complianceRollupEmailHtml({ body, entries: managerActionable, url }),
          text: `${body}\n${url}`,
          meta: { tenantId, category: 'compliance', automaticNotification: true },
        },
        { jobId: stableJobId('compliance-email', dispatchId) },
      )
    }
  }
  return true
}

// --- Equipment maintenance -------------------------------------------------

export type EquipmentMaintenanceDueEntry = {
  kind: 'inspection' | 'reminder' | 'maintenance'
  equipmentItemId: string
  itemName: string
  assetTag: string
  /** Schedule name (inspection type / label) or the reminder title. */
  title: string
  dueOn: string | null
  servicePlanId?: string
  dueDescription?: string
  /** Reminder assignee — self-targeted like compliance per-person alerts. */
  assigneePersonId?: string | null
}

/**
 * Equipment maintenance becoming due/overdue: per-unit inspection schedules
 * and ad-hoc reminders surfaced by the maintenance scan. Mirrors
 * emitComplianceTransitions — reminder assignees get a self-targeted alert,
 * the tenant's `equipment` audience gets a single rollup + email pointing at
 * the maintenance cockpit. The scan only passes entries it hasn't alerted for
 * this due cycle, so a still-overdue item never re-spams.
 */
export async function emitEquipmentMaintenanceDue(
  tenantId: string,
  entries: EquipmentMaintenanceDueEntry[],
  deliveryKey: string,
): Promise<void> {
  if (entries.length === 0) return
  const ctx = workerEventCtx(tenantId)
  if (!(await ctx.db((tx) => isNotificationCategoryEnabled(tx, tenantId, 'equipment')))) {
    return
  }
  // Map reminder assignees → their login user, for self-targeting.
  const personIds = [...new Set(entries.map((e) => e.assigneePersonId).filter(Boolean))] as string[]
  const personUser = new Map<string, string>()
  if (personIds.length > 0) {
    const rows = await ctx.db((tx) =>
      tx
        .select({ id: people.id, userId: people.userId })
        .from(people)
        .where(and(eq(people.tenantId, tenantId), inArray(people.id, personIds))),
    )
    for (const r of rows) if (r.userId) personUser.set(r.id, r.userId)
  }

  // 1. Self-targeted alert per assigned reminder.
  for (const e of entries) {
    const userId = e.assigneePersonId ? personUser.get(e.assigneePersonId) : null
    if (!userId || e.kind !== 'reminder') continue
    await enqueueNotification(
      {
        tenantId,
        userIds: [userId],
        category: 'equipment',
        type: 'equipment.reminder_due',
        title: `${e.title} is due`,
        body: `${e.itemName} (${e.assetTag}) — due ${e.dueOn}.`,
        i18n: {
          title: { source: '{value0} is due', values: { value0: e.title } },
          body: {
            source: '{value0} ({value1}) — due {value2}.',
            values: { value0: e.itemName, value1: e.assetTag, value2: e.dueOn ?? '' },
          },
        },
        linkPath: `/equipment/${e.equipmentItemId}?tab=inspections`,
        data: { equipmentItemId: e.equipmentItemId, dueOn: e.dueOn, self: true },
      },
      {
        jobId: stableJobId(
          'equipment-reminder',
          `${deliveryKey}\0${e.equipmentItemId}\0${e.dueOn}\0${e.title}`,
        ),
      },
    )
  }

  // 2. Single rollup to the tenant's equipment audience.
  const audience = await resolveAudience(ctx, tenantId, 'equipment', [])
  if (audience.length > 0) {
    const inspections = entries.filter((e) => e.kind === 'inspection').length
    const maintenance = entries.filter((e) => e.kind === 'maintenance').length
    const reminders = entries.filter((e) => e.kind === 'reminder').length
    const parts: string[] = []
    const selected: { word: string; count: number }[] = []
    if (inspections) {
      parts.push(`${inspections} inspection${inspections === 1 ? '' : 's'}`)
      selected.push({ word: 'inspections', count: inspections })
    }
    if (maintenance) {
      parts.push(`${maintenance} service task${maintenance === 1 ? '' : 's'}`)
      selected.push({ word: 'service tasks', count: maintenance })
    }
    if (reminders) {
      parts.push(`${reminders} reminder${reminders === 1 ? '' : 's'}`)
      selected.push({ word: 'reminders', count: reminders })
    }
    const title = `Equipment maintenance due: ${parts.join(' · ')}`
    const linkPath = '/equipment/maintenance'
    const url = appUrl(linkPath)
    await enqueueNotification(
      {
        tenantId,
        userIds: audience,
        category: 'equipment',
        type: 'equipment.maintenance_due',
        title,
        body: 'Open the maintenance cockpit for the full work list.',
        i18n: {
          title: {
            source: `Equipment maintenance due: ${selected.map((part, index) => `{value${index}} ${part.word}`).join(' · ')}`,
            values: Object.fromEntries(
              selected.map((part, index) => [`value${index}`, part.count]),
            ),
          },
          body: { source: 'Open the maintenance cockpit for the full work list.' },
        },
        linkPath,
        data: { inspections, maintenance, reminders },
      },
      { jobId: stableJobId('equipment-rollup', deliveryKey) },
    )
    const recipients = await emailsForUserIds(ctx, tenantId, audience)
    if (recipients.length > 0) {
      await enqueueEmail(
        {
          to: recipients,
          subject: title,
          html: maintenanceRollupEmailHtml({ title, entries, url }),
          text: `${title}.\n${url}`,
          meta: {
            tenantId,
            category: 'equipment',
            automaticNotification: true,
            equipmentMaintenanceReminder: true,
          },
        },
        { jobId: stableJobId('equipment-email', deliveryKey) },
      )
    }
  }
}

// Notification-group resolution (groups → people / userIds / emails). Server-only.
export * from './recipients'
export * from './outbox'
export * from './internal-auth'
