import 'server-only'

import { consumeRateLimit } from '@beaconhs/jobs/rate-limit'
import type { RequestContext } from '@beaconhs/tenant'

/** Enough for a batch of new photos, each of which gets a caption. */
const REQUESTS_PER_MINUTE = 40

/**
 * Ask before a model call that a person starts with one click. Every call is paid for by
 * the organisation, so one person has a budget across all features. Null means go ahead.
 */
export async function aiRequestRefusal(
  ctx: Pick<RequestContext, 'tenantId' | 'userId' | 'impersonation'>,
): Promise<string | null> {
  const { allowed } = await consumeRateLimit({
    key: `ai-request:${ctx.tenantId}:${ctx.impersonation?.actor.userId ?? ctx.userId}`,
    limit: REQUESTS_PER_MINUTE,
    windowSeconds: 60,
  })
  return allowed ? null : 'Too many AI requests. Wait a minute, then try again.'
}
