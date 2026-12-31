'use server'

// The ONLY mutation path for assistant-drafted writes. A draft tool returns a
// signed proposal; these actions run when the user clicks Apply. Each one:
//  1. blocks while impersonating, 2. re-checks the REAL module permission,
//  3. verifies the HMAC token (anti-tamper / anti-expiry), 4. re-checks any
//  referenced record's visibility (TOCTOU), 5. inserts exactly like the hand UI,
//  6. audits (flagged via:assistant) + emits + runs flows + revalidates.

import { createHash } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { revalidatePath } from 'next/cache'
import { correctiveActions, incidents } from '@beaconhs/db/schema'
import { assertNotImpersonating, can } from '@beaconhs/tenant'
import { authorTenantUserId } from '@beaconhs/tenant/journal-scope'
import { moduleFlowCommand, recordDomainEvent } from '@beaconhs/events'
import { correctiveActionCreatedEvent } from '@beaconhs/integrations'
import { recordIncidentCreated } from '@/lib/incident-events'
import { materializeEvidenceTargetObligations } from '@beaconhs/compliance'
import { requireRequestContext } from '@/lib/auth'
import { recordAuditInTransaction } from '@/lib/audit'
import { nextReference } from '@/lib/reference'
import { dateIsoInTimeZone } from '@/lib/datetime'
import { loadVisibleIncident } from '@/lib/assistant/tools-write'
import { verifyProposal, type CaPreview, type IncidentPreview } from '@/lib/assistant/proposals'

export type CommitResult =
  { ok: true; id: string; reference: string; href: string } | { ok: false; error: string }

function proposalRecordId(confirmToken: string): string {
  const hash = createHash('sha256').update(confirmToken).digest('hex')
  const variant = ((Number.parseInt(hash[16]!, 16) & 3) | 8).toString(16)
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-8${hash.slice(13, 16)}-${variant}${hash.slice(17, 20)}-${hash.slice(20, 32)}`
}

export async function commitCorrectiveAction(input: {
  preview: CaPreview
  confirmToken: string
}): Promise<CommitResult> {
  const ctx = await requireRequestContext()
  assertNotImpersonating(ctx, 'assistant write')
  if (!can(ctx, 'ca.create')) return { ok: false, error: 'You cannot create corrective actions.' }
  if (!verifyProposal('create_corrective_action', input.preview, input.confirmToken, ctx)) {
    return {
      ok: false,
      error: 'This draft expired or was modified. Ask the assistant to draft it again.',
    }
  }
  const p = input.preview

  // TOCTOU: the linked incident's visibility may have changed since drafting.
  if (p.sourceEntityId) {
    const visible = await ctx.db((tx) => loadVisibleIncident(ctx, tx, p.sourceEntityId!))
    if (!visible) return { ok: false, error: 'The linked incident is no longer accessible.' }
  }

  const proposalId = proposalRecordId(input.confirmToken)
  const row = await ctx.db(async (tx) => {
    const [existing] = await tx
      .select({ id: correctiveActions.id, reference: correctiveActions.reference })
      .from(correctiveActions)
      .where(eq(correctiveActions.id, proposalId))
      .limit(1)
    if (existing) return existing

    const reference = await nextReference(tx, ctx.tenantId, 'corrective_action')
    const [r] = await tx
      .insert(correctiveActions)
      .values({
        id: proposalId,
        tenantId: ctx.tenantId,
        reference,
        title: p.title,
        description: p.description,
        severity: p.severity,
        status: 'open',
        source: p.source,
        sourceEntityType: p.sourceEntityType,
        sourceEntityId: p.sourceEntityId,
        siteOrgUnitId: p.siteOrgUnitId,
        assignedOn: dateIsoInTimeZone(new Date(), ctx.timezone),
        dueOn: p.dueOn,
        assignedByTenantUserId: authorTenantUserId(ctx),
        ownerTenantUserId: authorTenantUserId(ctx),
      })
      .onConflictDoNothing({ target: correctiveActions.id })
      .returning({ id: correctiveActions.id, reference: correctiveActions.reference })
    if (r) {
      await recordDomainEvent(tx, {
        tenantId: ctx.tenantId,
        eventType: 'corrective_action.created',
        subjectId: r.id,
        dedupKey: `corrective_action.created:${r.id}`,
        payload: {
          notification: { kind: 'corrective_action_assigned', caId: r.id },
          integration: correctiveActionCreatedEvent(ctx.tenantId, {
            id: r.id,
            reference: r.reference,
            title: p.title,
            status: 'open',
            severity: p.severity,
            source: p.source,
            dueOn: p.dueOn,
            assignedOn: dateIsoInTimeZone(new Date(), ctx.timezone),
          }),
          web: moduleFlowCommand(ctx, {
            subjectId: r.id,
            moduleKey: 'corrective-actions',
            event: 'on_create',
          }),
        },
      })
      await materializeEvidenceTargetObligations(tx, ctx.tenantId, {
        sourceModule: 'corrective_action',
        targetRef: {},
      })
      await recordAuditInTransaction(tx, ctx, {
        entityType: 'corrective_action',
        entityId: r.id,
        action: 'create',
        summary: `Created ${r.reference} via assistant: ${p.title}`,
        metadata: { via: 'assistant' },
        after: { reference: r.reference, severity: p.severity, source: p.source, dueOn: p.dueOn },
      })
      return r
    }
    const [existingAfterRace] = await tx
      .select({ id: correctiveActions.id, reference: correctiveActions.reference })
      .from(correctiveActions)
      .where(eq(correctiveActions.id, proposalId))
      .limit(1)
    if (!existingAfterRace)
      throw new Error('Assistant proposal insert conflict had no matching record')
    return existingAfterRace
  })
  revalidatePath('/corrective-actions')
  return { ok: true, id: row.id, reference: row.reference, href: `/corrective-actions/${row.id}` }
}

export async function commitIncident(input: {
  preview: IncidentPreview
  confirmToken: string
}): Promise<CommitResult> {
  const ctx = await requireRequestContext()
  assertNotImpersonating(ctx, 'assistant write')
  if (!can(ctx, 'incidents.create')) return { ok: false, error: 'You cannot report incidents.' }
  if (!verifyProposal('create_incident', input.preview, input.confirmToken, ctx)) {
    return {
      ok: false,
      error: 'This draft expired or was modified. Ask the assistant to draft it again.',
    }
  }
  const p = input.preview
  const occurredAt = new Date(p.occurredAt)
  if (Number.isNaN(occurredAt.getTime()))
    return { ok: false, error: 'The drafted date is invalid.' }

  const proposalId = proposalRecordId(input.confirmToken)
  const row = await ctx.db(async (tx) => {
    const [existing] = await tx
      .select({ id: incidents.id, reference: incidents.reference })
      .from(incidents)
      .where(eq(incidents.id, proposalId))
      .limit(1)
    if (existing) return existing

    const reference = await nextReference(tx, ctx.tenantId, 'incident')
    const [r] = await tx
      .insert(incidents)
      .values({
        id: proposalId,
        tenantId: ctx.tenantId,
        reference,
        type: p.type,
        severity: p.severity,
        status: 'reported',
        title: p.title,
        description: p.description,
        occurredAt,
        location: p.location,
        reportedByTenantUserId: authorTenantUserId(ctx),
      })
      .onConflictDoNothing({ target: incidents.id })
      .returning({
        id: incidents.id,
        reference: incidents.reference,
        type: incidents.type,
        severity: incidents.severity,
        status: incidents.status,
        title: incidents.title,
        description: incidents.description,
        occurredAt: incidents.occurredAt,
        location: incidents.location,
        isDraft: incidents.isDraft,
      })
    if (r) {
      await recordIncidentCreated(tx, ctx, r)
      await recordAuditInTransaction(tx, ctx, {
        entityType: 'incident',
        entityId: r.id,
        action: 'create',
        summary: `Reported ${r.reference} via assistant: ${p.title}`,
        metadata: { via: 'assistant' },
        after: { reference: r.reference, type: p.type, severity: p.severity },
      })
      return r
    }
    const [existingAfterRace] = await tx
      .select({ id: incidents.id, reference: incidents.reference })
      .from(incidents)
      .where(eq(incidents.id, proposalId))
      .limit(1)
    if (!existingAfterRace)
      throw new Error('Assistant proposal insert conflict had no matching record')
    return existingAfterRace
  })
  revalidatePath('/incidents')
  return { ok: true, id: row.id, reference: row.reference, href: `/incidents/${row.id}` }
}
