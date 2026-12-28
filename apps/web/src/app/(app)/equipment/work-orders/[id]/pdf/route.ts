// GET /equipment/work-orders/:id/pdf
//
// Render a fresh work-order PDF on demand and stream it back to the browser.

import { and, eq, isNull } from 'drizzle-orm'
import { equipmentWorkOrders } from '@beaconhs/db/schema'
import { assertCan } from '@beaconhs/tenant'
import { requireRequestContext } from '@/lib/auth'
import { recordAudit } from '@/lib/audit'
import { canManageModule } from '@/lib/module-admin/guard'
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
  if (!ctx.tenantId) {
    return Response.json({ error: 'No active tenant' }, { status: 400 })
  }
  assertCan(ctx, 'equipment.read.all')

  const [workOrder] = await ctx.db((tx) =>
    tx
      .select({ id: equipmentWorkOrders.id })
      .from(equipmentWorkOrders)
      .where(
        and(
          eq(equipmentWorkOrders.id, id),
          canManageModule(ctx, 'equipment') ? undefined : isNull(equipmentWorkOrders.deletedAt),
        ),
      )
      .limit(1),
  )
  if (!workOrder) return Response.json({ error: 'Not found' }, { status: 404 })

  await recordAudit(ctx, {
    entityType: 'equipment_work_order',
    entityId: id,
    action: 'export',
    summary: 'Exported PDF',
    metadata: { format: 'pdf' },
  })

  return renderModulePdfResponse(ctx, { moduleKey: 'equipment', recordId: id })
}
