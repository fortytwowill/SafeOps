'use server'

// Server actions for the PPE TYPE builder. A type owns its criteria directly,
// organised into kind-scoped groups (pre-use / annual each have their own
// sections); banks are only an import source. Criteria carry PPE's severity +
// requires-photo, preserved through the bank import snapshot.
//
// Typed object args (not FormData) — the builder is a client component that
// calls them imperatively inside a transition.

import { revalidatePath } from 'next/cache'
import { and, asc, eq, isNull, sql } from 'drizzle-orm'
import type { Database } from '@beaconhs/db'
import {
  ppeCriteriaBankCriteria,
  ppeCriteriaBanks,
  ppeTypeCriteriaGroups,
  ppeTypeInspectionCriteria,
  ppeTypes,
} from '@beaconhs/db/schema'
import { requireRequestContext } from '@/lib/auth'
import { assertCanManageModule } from '@/lib/module-admin/guard'
import { requireUuidArrayInput } from '@/lib/mutation-input'
import { recordAudit, recordAuditInTransaction } from '@/lib/audit'
import { auditedPatch } from '@/lib/audit-patch'
import { deletePpeTypeInTransaction } from '@/lib/ppe-type-deletion'

type Kind = 'pre_use' | 'annual'
type Severity = 'low' | 'medium' | 'high' | 'critical'
const SEVERITIES = ['low', 'medium', 'high', 'critical'] as const
function parseKind(v: unknown): Kind {
  return v === 'annual' ? 'annual' : 'pre_use'
}
function parseSeverity(v: unknown): Severity {
  return typeof v === 'string' && (SEVERITIES as readonly string[]).includes(v)
    ? (v as Severity)
    : 'medium'
}

async function manageCtx() {
  const ctx = await requireRequestContext()
  assertCanManageModule(ctx, 'ppe')
  return ctx
}

function revalidateType(id: string) {
  revalidatePath(`/ppe/types/${id}`)
  revalidatePath('/ppe/types')
}

/** A section or question named by the caller must sit under the type it says it edits. */
async function lockGroup(tx: Database, typeId: string, id: string) {
  const [group] = await tx
    .select()
    .from(ppeTypeCriteriaGroups)
    .where(and(eq(ppeTypeCriteriaGroups.id, id), eq(ppeTypeCriteriaGroups.ppeTypeId, typeId)))
    .limit(1)
    .for('update')
  if (!group) throw new Error('Section not found')
  return group
}

// --- type settings ---------------------------------------------------------

export async function updateType(input: {
  id: string
  name: string
  category: string | null
  isInspectable: boolean
  everyDays: number | null
  requiresCertificate: boolean
  sizingScheme: string[] | null
}) {
  const ctx = await manageCtx()
  const name = input.name.trim()
  if (!name) throw new Error('Name is required')
  // The jsonb config blob carries both the inspection cadence and the
  // certificate-required flag; build it from whichever pieces are set so the
  // cert flag survives toggling inspectability on/off.
  const schedule: { everyDays?: number; requiresCertificate?: boolean } = {}
  if (input.isInspectable && input.everyDays) schedule.everyDays = input.everyDays
  if (input.requiresCertificate) schedule.requiresCertificate = true
  await ctx.db((tx) =>
    tx
      .update(ppeTypes)
      .set({
        name,
        category: input.category?.trim() || null,
        isInspectable: input.isInspectable,
        inspectionSchedule: Object.keys(schedule).length > 0 ? schedule : null,
        sizingScheme:
          input.sizingScheme && input.sizingScheme.length > 0 ? input.sizingScheme : null,
      })
      .where(and(eq(ppeTypes.id, input.id), eq(ppeTypes.tenantId, ctx.tenantId))),
  )
  await recordAudit(ctx, {
    entityType: 'ppe_type',
    entityId: input.id,
    action: 'update',
    summary: `Updated PPE type "${name}"`,
    after: {
      name,
      category: input.category,
      isInspectable: input.isInspectable,
      requiresCertificate: input.requiresCertificate,
    },
  })
  revalidateType(input.id)
}

export async function deleteType(input: { id: string }) {
  const ctx = await manageCtx()
  await ctx.db(async (tx) => {
    await deletePpeTypeInTransaction(tx, ctx.tenantId, input.id)
    await recordAuditInTransaction(tx, ctx, {
      entityType: 'ppe_type',
      entityId: input.id,
      action: 'delete',
      summary: 'Deleted PPE type',
    })
  })
  revalidatePath('/ppe/types')
}

// --- groups (kind-scoped sections) -----------------------------------------

export async function addTypeGroup(input: { typeId: string; kind: string; label?: string }) {
  const ctx = await manageCtx()
  const kind = parseKind(input.kind)
  const id = await ctx.db(async (tx) => {
    const [maxRow] = await tx
      .select({
        m: sql<number>`coalesce(max(${ppeTypeCriteriaGroups.sequence}), -1)`.mapWith(Number),
      })
      .from(ppeTypeCriteriaGroups)
      .where(
        and(
          eq(ppeTypeCriteriaGroups.ppeTypeId, input.typeId),
          eq(ppeTypeCriteriaGroups.inspectionKind, kind),
        ),
      )
    const [row] = await tx
      .insert(ppeTypeCriteriaGroups)
      .values({
        tenantId: ctx.tenantId,
        ppeTypeId: input.typeId,
        inspectionKind: kind,
        sequence: Number(maxRow?.m ?? -1) + 1,
        label: input.label?.trim() || 'New section',
      })
      .returning({ id: ppeTypeCriteriaGroups.id })
    return row?.id
  })
  await recordAudit(ctx, {
    entityType: 'ppe_type',
    entityId: input.typeId,
    action: 'update',
    summary: 'Added a criteria section',
  })
  revalidateType(input.typeId)
  return { id }
}

export async function renameTypeGroup(input: { typeId: string; id: string; label: string }) {
  const ctx = await manageCtx()
  await ctx.db(async (tx) => {
    const group = await lockGroup(tx, input.typeId, input.id)
    const patch = { label: input.label.trim() || 'Section' }
    const change = auditedPatch(group, patch)
    if (!change) return
    await tx.update(ppeTypeCriteriaGroups).set(patch).where(eq(ppeTypeCriteriaGroups.id, group.id))
    await recordAuditInTransaction(tx, ctx, {
      entityType: 'ppe_type',
      entityId: input.typeId,
      action: 'update',
      summary: 'Renamed a criteria section',
      ...change,
    })
  })
  revalidateType(input.typeId)
}

export async function deleteTypeGroup(input: { typeId: string; id: string }) {
  const ctx = await manageCtx()
  await ctx.db(async (tx) => {
    const group = await lockGroup(tx, input.typeId, input.id)
    // Keep the criteria — orphan them back to "Ungrouped".
    await tx
      .update(ppeTypeInspectionCriteria)
      .set({ groupId: null })
      .where(eq(ppeTypeInspectionCriteria.groupId, group.id))
    await tx.delete(ppeTypeCriteriaGroups).where(eq(ppeTypeCriteriaGroups.id, group.id))
    await recordAuditInTransaction(tx, ctx, {
      entityType: 'ppe_type',
      entityId: input.typeId,
      action: 'update',
      summary: 'Removed a criteria section',
      before: { label: group.label },
    })
  })
  revalidateType(input.typeId)
}

export async function reorderTypeGroups(input: { typeId: string; kind: string; ids: string[] }) {
  const ctx = await manageCtx()
  requireUuidArrayInput(input.ids, 'Order', { min: 0, max: 500 })
  await ctx.db(async (tx) => {
    const moved: string[] = []
    for (let i = 0; i < input.ids.length; i++) {
      const rows = await tx
        .update(ppeTypeCriteriaGroups)
        .set({ sequence: i })
        .where(
          and(
            eq(ppeTypeCriteriaGroups.id, input.ids[i]!),
            eq(ppeTypeCriteriaGroups.ppeTypeId, input.typeId),
          ),
        )
        .returning({ id: ppeTypeCriteriaGroups.id })
      moved.push(...rows.map((row) => row.id))
    }
    if (moved.length === 0) return
    await recordAuditInTransaction(tx, ctx, {
      entityType: 'ppe_type',
      entityId: input.typeId,
      action: 'update',
      summary: 'Reordered the criteria sections',
      after: { groupIds: moved },
    })
  })
  revalidateType(input.typeId)
}

// --- criteria --------------------------------------------------------------

export async function addTypeCriterion(input: {
  typeId: string
  kind: string
  groupId: string | null
  question: string
  description?: string | null
  severity?: string
  requiresPhoto?: boolean
}) {
  const ctx = await manageCtx()
  const kind = parseKind(input.kind)
  const question = input.question.trim()
  if (!question) throw new Error('Question is required')
  const id = await ctx.db(async (tx) => {
    if (input.groupId) await lockGroup(tx, input.typeId, input.groupId)
    const [maxRow] = await tx
      .select({
        m: sql<number>`coalesce(max(${ppeTypeInspectionCriteria.entityOrder}), -1)`.mapWith(Number),
      })
      .from(ppeTypeInspectionCriteria)
      .where(
        and(
          eq(ppeTypeInspectionCriteria.ppeTypeId, input.typeId),
          eq(ppeTypeInspectionCriteria.inspectionKind, kind),
          input.groupId
            ? eq(ppeTypeInspectionCriteria.groupId, input.groupId)
            : isNull(ppeTypeInspectionCriteria.groupId),
        ),
      )
    const [row] = await tx
      .insert(ppeTypeInspectionCriteria)
      .values({
        tenantId: ctx.tenantId,
        ppeTypeId: input.typeId,
        groupId: input.groupId,
        inspectionKind: kind,
        question,
        description: input.description?.trim() || null,
        severity: parseSeverity(input.severity),
        requiresPhoto: Boolean(input.requiresPhoto),
        entityOrder: Number(maxRow?.m ?? -1) + 1,
      })
      .returning({ id: ppeTypeInspectionCriteria.id })
    return row?.id
  })
  await recordAudit(ctx, {
    entityType: 'ppe_type',
    entityId: input.typeId,
    action: 'update',
    summary: `Added criterion: "${question.slice(0, 60)}"`,
  })
  revalidateType(input.typeId)
  return { id }
}

export async function updateTypeCriterion(input: {
  typeId: string
  kind: string
  id: string
  question?: string
  description?: string | null
  severity?: string
  requiresPhoto?: boolean
  groupId?: string | null
}) {
  const ctx = await manageCtx()
  const kind = parseKind(input.kind)
  await ctx.db(async (tx) => {
    const [current] = await tx
      .select()
      .from(ppeTypeInspectionCriteria)
      .where(
        and(
          eq(ppeTypeInspectionCriteria.id, input.id),
          eq(ppeTypeInspectionCriteria.ppeTypeId, input.typeId),
        ),
      )
      .limit(1)
      .for('update')
    if (!current) throw new Error('Criterion not found')
    const patch: Record<string, unknown> = {}
    if (input.question !== undefined) patch.question = input.question.trim() || 'Criterion'
    if (input.description !== undefined) patch.description = input.description?.trim() || null
    if (input.severity !== undefined) patch.severity = parseSeverity(input.severity)
    if (input.requiresPhoto !== undefined) patch.requiresPhoto = input.requiresPhoto
    // Moving to a different section appends to the end of that section.
    if (input.groupId !== undefined && (current.groupId ?? null) !== (input.groupId ?? null)) {
      if (input.groupId) await lockGroup(tx, input.typeId, input.groupId)
      const [maxRow] = await tx
        .select({
          m: sql<number>`coalesce(max(${ppeTypeInspectionCriteria.entityOrder}), -1)`.mapWith(
            Number,
          ),
        })
        .from(ppeTypeInspectionCriteria)
        .where(
          and(
            eq(ppeTypeInspectionCriteria.ppeTypeId, input.typeId),
            eq(ppeTypeInspectionCriteria.inspectionKind, kind),
            input.groupId
              ? eq(ppeTypeInspectionCriteria.groupId, input.groupId)
              : isNull(ppeTypeInspectionCriteria.groupId),
          ),
        )
      patch.groupId = input.groupId
      patch.entityOrder = Number(maxRow?.m ?? -1) + 1
    }
    const change = auditedPatch(current, patch)
    if (!change) return
    await tx
      .update(ppeTypeInspectionCriteria)
      .set(patch)
      .where(eq(ppeTypeInspectionCriteria.id, current.id))
    await recordAuditInTransaction(tx, ctx, {
      entityType: 'ppe_type',
      entityId: input.typeId,
      action: 'update',
      summary: `Updated criterion: "${current.question.slice(0, 60)}"`,
      metadata: { criterionId: current.id },
      ...change,
    })
  })
  revalidateType(input.typeId)
}

export async function deleteTypeCriterion(input: { typeId: string; id: string }) {
  const ctx = await manageCtx()
  await ctx.db(async (tx) => {
    const [removed] = await tx
      .delete(ppeTypeInspectionCriteria)
      .where(
        and(
          eq(ppeTypeInspectionCriteria.id, input.id),
          eq(ppeTypeInspectionCriteria.ppeTypeId, input.typeId),
        ),
      )
      .returning({ question: ppeTypeInspectionCriteria.question })
    if (!removed) throw new Error('Criterion not found')
    await recordAuditInTransaction(tx, ctx, {
      entityType: 'ppe_type',
      entityId: input.typeId,
      action: 'update',
      summary: 'Removed a criterion',
      before: removed,
    })
  })
  revalidateType(input.typeId)
}

export async function reorderTypeCriteria(input: {
  typeId: string
  groupId: string | null
  ids: string[]
}) {
  const ctx = await manageCtx()
  requireUuidArrayInput(input.ids, 'Order', { min: 0, max: 500 })
  await ctx.db(async (tx) => {
    if (input.groupId) await lockGroup(tx, input.typeId, input.groupId)
    const moved: string[] = []
    for (let i = 0; i < input.ids.length; i++) {
      const rows = await tx
        .update(ppeTypeInspectionCriteria)
        .set({ entityOrder: i, groupId: input.groupId })
        .where(
          and(
            eq(ppeTypeInspectionCriteria.id, input.ids[i]!),
            eq(ppeTypeInspectionCriteria.ppeTypeId, input.typeId),
          ),
        )
        .returning({ id: ppeTypeInspectionCriteria.id })
      moved.push(...rows.map((row) => row.id))
    }
    if (moved.length === 0) return
    await recordAuditInTransaction(tx, ctx, {
      entityType: 'ppe_type',
      entityId: input.typeId,
      action: 'update',
      summary: 'Reordered criteria',
      after: { groupId: input.groupId, criterionIds: moved },
    })
  })
  revalidateType(input.typeId)
}

// --- import from a PPE criteria bank ----------------------------------------

export async function importBankIntoType(input: { typeId: string; bankId: string; kind: string }) {
  const ctx = await manageCtx()
  const kind = parseKind(input.kind)
  const result = await ctx.db(async (tx) => {
    const [bank] = await tx
      .select({ id: ppeCriteriaBanks.id, name: ppeCriteriaBanks.name })
      .from(ppeCriteriaBanks)
      .where(eq(ppeCriteriaBanks.id, input.bankId))
      .limit(1)
    if (!bank) throw new Error('Bank not found')
    const criteria = await tx
      .select()
      .from(ppeCriteriaBankCriteria)
      .where(eq(ppeCriteriaBankCriteria.bankId, input.bankId))
      .orderBy(asc(ppeCriteriaBankCriteria.sequence))

    const [maxRow] = await tx
      .select({
        m: sql<number>`coalesce(max(${ppeTypeCriteriaGroups.sequence}), -1)`.mapWith(Number),
      })
      .from(ppeTypeCriteriaGroups)
      .where(
        and(
          eq(ppeTypeCriteriaGroups.ppeTypeId, input.typeId),
          eq(ppeTypeCriteriaGroups.inspectionKind, kind),
        ),
      )
    const groupSeq = Number(maxRow?.m ?? -1) + 1
    const [group] = await tx
      .insert(ppeTypeCriteriaGroups)
      .values({
        tenantId: ctx.tenantId,
        ppeTypeId: input.typeId,
        inspectionKind: kind,
        sequence: groupSeq,
        label: bank.name,
      })
      .returning({ id: ppeTypeCriteriaGroups.id })

    const insertedCriteria =
      group && criteria.length > 0
        ? await tx
            .insert(ppeTypeInspectionCriteria)
            .values(
              criteria.map((c, i) => ({
                tenantId: ctx.tenantId,
                ppeTypeId: input.typeId,
                groupId: group.id,
                inspectionKind: kind,
                entityOrder: i,
                question: c.question,
                description: c.description,
                severity: c.severity,
                requiresPhoto: c.requiresPhoto,
                sourceBankId: input.bankId,
                sourceBankCriterionId: c.id,
              })),
            )
            .returning({
              id: ppeTypeInspectionCriteria.id,
              groupId: ppeTypeInspectionCriteria.groupId,
              sequence: ppeTypeInspectionCriteria.entityOrder,
              question: ppeTypeInspectionCriteria.question,
              description: ppeTypeInspectionCriteria.description,
              severity: ppeTypeInspectionCriteria.severity,
              requiresPhoto: ppeTypeInspectionCriteria.requiresPhoto,
            })
        : []
    return {
      group: group
        ? { id: group.id, label: bank.name, sequence: groupSeq, inspectionKind: kind }
        : null,
      criteria: insertedCriteria,
      bankName: bank.name,
    }
  })
  await recordAudit(ctx, {
    entityType: 'ppe_type',
    entityId: input.typeId,
    action: 'update',
    summary: `Imported ${result.criteria.length} criteria from bank "${result.bankName}"`,
  })
  revalidateType(input.typeId)
  return result
}
