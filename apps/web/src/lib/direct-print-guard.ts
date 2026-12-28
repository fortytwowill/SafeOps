import { NextResponse } from 'next/server'
import { consumeRateLimit } from '@beaconhs/jobs/rate-limit'
import { can, type RequestContext } from '@beaconhs/tenant'
import { canManageModule } from '@/lib/module-admin/guard'

const CARDS_PER_HOUR = 200

/** Printing uses the workspace's printer and card stock, so seeing a credential is not enough. */
export function canPrintTrainingCards(ctx: RequestContext): boolean {
  return can(ctx, 'training.record.create') || canManageModule(ctx, 'training')
}

/** Why this request may not reach the card printer, or null when it may. Call after the access checks. */
export async function refuseDirectPrint(
  request: Request,
  ctx: Pick<RequestContext, 'tenantId' | 'userId' | 'impersonation'>,
): Promise<Response | null> {
  // The session cookie also travels with requests from sibling subdomains.
  const fetchSite = request.headers.get('sec-fetch-site')
  if (fetchSite && fetchSite !== 'same-origin') {
    return NextResponse.json({ error: 'Not authorized.' }, { status: 403 })
  }
  try {
    const rate = await consumeRateLimit({
      key: `direct-print:${ctx.tenantId}:${ctx.impersonation?.actor.userId ?? ctx.userId}`,
      limit: CARDS_PER_HOUR,
      windowSeconds: 3600,
    })
    if (rate.allowed) return null
  } catch (error) {
    console.error('[direct-print] limiter unavailable', error)
    return NextResponse.json({ error: 'Direct printing failed.' }, { status: 503 })
  }
  return NextResponse.json(
    { error: 'You have printed many cards in the last hour. Try again later.' },
    { status: 429 },
  )
}
