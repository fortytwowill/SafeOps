// Per-automation delivery — the unit of work the worker runs. Loads ONE
// automation, resolves its destination, hands it the
// event's items + prior external refs, delivers, reconciles the ledger and the
// row's status. Returns {ok,error} so the worker can throw → retry. Never throws
// itself for a delivery failure (only a thrown infra error would propagate).

import { oneLine } from '@beaconhs/sync'
import { and, eq, isNull, ne } from 'drizzle-orm'
import { integrationExportLog, tenantIntegrations } from '@beaconhs/db/schema'
import { unsealSecret } from '@beaconhs/sync'
import type { Database } from '@beaconhs/db'
import { getDestination } from './destinations/registry'
import type { DeliverRef, DeliverResult, IntegrationEvent } from './types'

// The minimal context dispatch needs — a tenant id + the RLS-scoped executor.
// Satisfied by both the web RequestContext and a worker-built ctx.
export interface DispatchCtx {
  tenantId: string
  db: <T>(fn: (tx: Database) => Promise<T>) => Promise<T>
}

type Sealed = Record<string, { ciphertext: string; nonce: string }>

function unsealAll(secrets: Sealed | null | undefined): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(secrets ?? {})) {
    const plain = unsealSecret(v)
    if (plain != null) out[k] = plain
  }
  return out
}

interface PriorDelivery {
  refs: string[]
  retryRefs: string[]
  complete: boolean
  /** When the newest event in the ledger happened (ISO). */
  eventAt?: string
}

export function summarizePriorDelivery(
  rows: readonly {
    externalRef: string | null
    status: string
    detail?: Record<string, unknown> | null
  }[],
): PriorDelivery {
  const refs = rows.map((row) => row.externalRef).filter((ref): ref is string => !!ref)
  const eventAt = rows
    .map((row) => row.detail?.eventAt)
    .filter((at): at is string => typeof at === 'string')
    .sort()
    .at(-1)
  return {
    refs,
    retryRefs: rows
      .filter((row) => row.status !== 'pushed')
      .map((row) => row.externalRef)
      .filter((ref): ref is string => !!ref),
    complete: refs.length > 0 && rows.every((row) => row.status === 'pushed'),
    ...(eventAt ? { eventAt } : {}),
  }
}

async function loadPriorDelivery(
  ctx: DispatchCtx,
  automationId: string,
  triggerKey: string,
  subjectId: string,
): Promise<PriorDelivery> {
  const rows = await ctx.db((tx) =>
    tx
      .select({
        externalRef: integrationExportLog.externalRef,
        status: integrationExportLog.status,
        detail: integrationExportLog.detail,
      })
      .from(integrationExportLog)
      .where(
        and(
          eq(integrationExportLog.tenantId, ctx.tenantId),
          eq(integrationExportLog.automationId, automationId),
          eq(integrationExportLog.subjectType, triggerKey),
          eq(integrationExportLog.subjectId, subjectId),
        ),
      ),
  )
  return summarizePriorDelivery(rows)
}

async function replaceRefs(
  ctx: DispatchCtx,
  automationId: string,
  destinationKey: string,
  triggerKey: string,
  subjectId: string,
  refs: DeliverRef[],
  status: 'pushed' | 'failed',
  eventAt: string | undefined,
): Promise<void> {
  // An emptied snapshot has no external rows, but its time must stay on record.
  const rows: { externalRef: string | null; detail?: Record<string, unknown> }[] =
    refs.length === 0 && eventAt ? [{ externalRef: null }] : refs
  await ctx.db(async (tx) => {
    await tx
      .delete(integrationExportLog)
      .where(
        and(
          eq(integrationExportLog.tenantId, ctx.tenantId),
          eq(integrationExportLog.automationId, automationId),
          eq(integrationExportLog.subjectType, triggerKey),
          eq(integrationExportLog.subjectId, subjectId),
        ),
      )
    if (rows.length > 0) {
      await tx.insert(integrationExportLog).values(
        rows.map((r) => ({
          tenantId: ctx.tenantId,
          automationId,
          subjectType: triggerKey,
          subjectId,
          externalSystem: destinationKey,
          externalRef: r.externalRef,
          status,
          detail: eventAt ? { ...r.detail, eventAt } : r.detail,
        })),
      )
    }
  })
}

/**
 * Whether a failed delivery result still needs a ledger row of its own.
 * A destination that fails before creating anything (connection refused,
 * TLS error, missing config) returns no refs; without a row the failure is
 * invisible in the delivery history even though the event was published.
 */
export function needsFailureRecord(result: DeliverResult): boolean {
  return !result.ok && (result.refs === undefined || result.refs.length === 0)
}

async function recordFailedDelivery(
  ctx: DispatchCtx,
  automationId: string,
  destinationKey: string,
  triggerKey: string,
  subjectId: string,
  error: string,
): Promise<void> {
  await ctx.db(async (tx) => {
    // One current failure row per (automation, subject): drop the superseded
    // no-ref failure rows, but keep real external refs (they may still need
    // reversal on retry, and pushed refs are delivery history).
    await tx
      .delete(integrationExportLog)
      .where(
        and(
          eq(integrationExportLog.tenantId, ctx.tenantId),
          eq(integrationExportLog.automationId, automationId),
          eq(integrationExportLog.subjectType, triggerKey),
          eq(integrationExportLog.subjectId, subjectId),
          eq(integrationExportLog.status, 'failed'),
          isNull(integrationExportLog.externalRef),
        ),
      )
    await tx.insert(integrationExportLog).values({
      tenantId: ctx.tenantId,
      automationId,
      subjectType: triggerKey,
      subjectId,
      externalSystem: destinationKey,
      externalRef: null,
      status: 'failed',
      detail: { error },
    })
  })
}

async function clearFailureRecords(
  ctx: DispatchCtx,
  automationId: string,
  triggerKey: string,
  subjectId: string,
): Promise<void> {
  await ctx.db((tx) =>
    tx
      .delete(integrationExportLog)
      .where(
        and(
          eq(integrationExportLog.tenantId, ctx.tenantId),
          eq(integrationExportLog.automationId, automationId),
          eq(integrationExportLog.subjectType, triggerKey),
          eq(integrationExportLog.subjectId, subjectId),
          ne(integrationExportLog.status, 'pushed'),
          isNull(integrationExportLog.externalRef),
        ),
      ),
  )
}

export async function dispatchOne(
  ctx: DispatchCtx,
  automationId: string,
  event: IntegrationEvent,
): Promise<{ ok: boolean; error?: string; summary?: string }> {
  const row = await ctx.db(async (tx) => {
    const [r] = await tx
      .select()
      .from(tenantIntegrations)
      .where(and(eq(tenantIntegrations.id, automationId), isNull(tenantIntegrations.deletedAt)))
      .limit(1)
    return r ?? null
  })
  if (!row || !row.enabled) return { ok: true } // disabled/removed since enqueue — no-op
  const dest = getDestination(row.destinationKey)
  if (!dest) return { ok: true }

  const config = (row.config as Record<string, unknown>) ?? {}
  const mapping = (config.mapping as Record<string, unknown>) ?? {}
  const oncePerRecord = config.oncePerRecord === true

  let prior: PriorDelivery = { refs: [], retryRefs: [], complete: false }
  try {
    prior = await loadPriorDelivery(ctx, automationId, event.type, event.subjectId)
  } catch (error) {
    return {
      ok: false,
      error: `Cannot verify the outbound delivery ledger: ${error instanceof Error ? error.message : String(error)}`,
    }
  }
  if (oncePerRecord && prior.complete) return { ok: true } // already delivered for this record
  // These destinations mirror the record's state: a late retry of an older event
  // would put superseded data back.
  const mirrorsState = dest.reversible || config.wholeEvent === true || config.wholeEvent === 'true'
  if (mirrorsState && event.occurredAt && prior.eventAt && event.occurredAt < prior.eventAt) {
    return { ok: true, summary: 'Skipped: a newer event was already delivered.' }
  }

  const log = (level: 'info' | 'warn' | 'error', msg: string) => {
    const line = oneLine(`[integration:${row.name ?? row.id}] ${msg}`)
    if (level === 'error') console.error(line)
    else if (level === 'warn') console.warn(line)
    else console.log(line)
  }

  let result: DeliverResult
  try {
    result = await dest.deliver({
      tenantId: ctx.tenantId,
      db: ctx.db,
      config,
      secrets: unsealAll(row.secrets as Sealed),
      mapping,
      items: event.items,
      subjectId: event.subjectId,
      triggerKey: event.type,
      priorRefs: prior.refs,
      retryRefs: prior.retryRefs,
      oncePerRecord,
      log,
    })
  } catch (e) {
    result = { ok: false, error: e instanceof Error ? e.message : String(e) }
  }

  // Destination warnings ride on the first ref's detail so delivery history
  // and the source record can show what was skipped without a second ledger.
  if (result.warnings && result.warnings.length > 0 && result.refs && result.refs.length > 0) {
    result = {
      ...result,
      refs: result.refs.map((r, i) =>
        i === 0 ? { ...r, detail: { ...r.detail, warnings: result.warnings } } : r,
      ),
    }
  }

  // Persist an explicitly returned ref set, including an empty one that clears
  // stale refs. Partial results are marked failed: a retry receives those refs
  // as retryRefs, while oncePerRecord only suppresses a fully pushed delivery.
  // A failed delivery with no refs must NOT clear prior refs (a retry may
  // still need to reverse them); it gets a no-ref failure row below instead.
  if (result.refs !== undefined && !needsFailureRecord(result)) {
    try {
      await replaceRefs(
        ctx,
        automationId,
        dest.key,
        event.type,
        event.subjectId,
        result.refs,
        result.ok ? 'pushed' : 'failed',
        event.occurredAt,
      )
    } catch (error) {
      result = {
        ...result,
        ok: false,
        error: `Outbound delivery could not be recorded safely: ${error instanceof Error ? error.message : String(error)}`,
      }
    }
  }

  // A failure that created nothing must still appear in the delivery
  // history; a success clears any earlier no-ref failure rows for the
  // subject (replaceRefs already removed them when it ran, this covers
  // destinations that succeed without returning refs).
  try {
    if (needsFailureRecord(result)) {
      await recordFailedDelivery(
        ctx,
        automationId,
        dest.key,
        event.type,
        event.subjectId,
        result.error ?? 'Outbound delivery failed',
      )
    } else if (result.ok && result.refs === undefined) {
      await clearFailureRecords(ctx, automationId, event.type, event.subjectId)
    }
  } catch (error) {
    if (result.ok) {
      result = {
        ...result,
        ok: false,
        error: `Outbound delivery could not be recorded safely: ${error instanceof Error ? error.message : String(error)}`,
      }
    }
  }

  try {
    await ctx.db((tx) =>
      tx
        .update(tenantIntegrations)
        .set({
          lastRunAt: new Date(),
          status: result.ok ? 'ready' : 'error',
          lastError: result.ok ? null : (result.error ?? 'Unknown error'),
        })
        .where(eq(tenantIntegrations.id, automationId)),
    )
  } catch {
    /* status bookkeeping is best-effort */
  }

  return { ok: result.ok, error: result.error, summary: result.summary }
}
