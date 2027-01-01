// GET /equipment/inspections/:id/pdf
//
// Render an equipment check PDF on demand — the printable record of one
// pre-use/periodic inspection with every criterion as a line item. Uses the
// tenant's configured template for the `equipment-inspections` module when one
// is set, else the generic record summary.

import { and, eq, isNull } from 'drizzle-orm'
import { equipmentInspectionRecords, equipmentItems } from '@beaconhs/db/schema'
import { requireRequestContext } from '@/lib/auth'
import { canSeeEquipmentInspection } from '../../_lib'
import { recordAudit } from '@/lib/audit'
import { renderModulePdfResponse } from '@/lib/module-pdf'
import { isUuid } from '@/lib/list-params'
import { isRouterPrefetch } from '@/lib/router-prefetch'

export const dynamic = 'force-dynamic'

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  if (isRouterPrefetch(request)) return new Response(null, { status: 204 })

  const { id } = await params
  if (!isUuid(id)) return Response.json({ error: 'Not found' }, { status: 404 })

  const ctx = await requireRequestContext()
  if (!ctx.tenantId) return Response.json({ error: 'No active tenant' }, { status: 400 })

  // The same rule as the record page, so inspectors keep their own checks.
  const visible = await ctx.db(async (tx) => {
    const [row] = await tx
      .select({ record: equipmentInspectionRecords, item: equipmentItems })
      .from(equipmentInspectionRecords)
      .leftJoin(equipmentItems, eq(equipmentItems.id, equipmentInspectionRecords.equipmentItemId))
      .where(
        and(eq(equipmentInspectionRecords.id, id), isNull(equipmentInspectionRecords.deletedAt)),
      )
      .limit(1)
    if (!row) return false
    return canSeeEquipmentInspection(ctx, tx, row.record, row.item)
  })
  if (!visible) return Response.json({ error: 'Not found' }, { status: 404 })

  const response = await renderModulePdfResponse(ctx, {
    moduleKey: 'equipment-inspections',
    recordId: id,
  })
  if (response.ok) {
    await recordAudit(ctx, {
      entityType: 'equipment_inspection_record',
      entityId: id,
      action: 'export',
      summary: 'Exported PDF',
      metadata: { format: 'pdf' },
    })
  }
  return response
}
