import 'server-only'

import { consumeRateLimit } from '@beaconhs/jobs/rate-limit'
import type { RequestContext } from '@beaconhs/tenant'

const MAX_RECORD_EMAIL_RECIPIENTS = 100
const RECIPIENTS_PER_HOUR = 300

export class RecordEmailLimitError extends Error {
  override readonly name = 'RecordEmailLimitError'
}

/**
 * Ask before queueing an email whose recipients and text a person typed. The
 * mail leaves from the organisation's own address, so one person has a budget
 * of recipients per hour across all modules, test sends included.
 */
export async function assertRecordEmailAllowed(
  ctx: Pick<RequestContext, 'tenantId' | 'userId' | 'impersonation'>,
  recipients: readonly string[],
): Promise<void> {
  if (recipients.length > MAX_RECORD_EMAIL_RECIPIENTS) {
    throw new RecordEmailLimitError('An email may have at most 100 recipients.')
  }
  const rate = await consumeRateLimit({
    key: `record-email:${ctx.tenantId}:${ctx.impersonation?.actor.userId ?? ctx.userId}`,
    limit: RECIPIENTS_PER_HOUR,
    windowSeconds: 3600,
    cost: recipients.length,
  })
  if (!rate.allowed) {
    throw new RecordEmailLimitError('You have sent many emails in the last hour. Try again later.')
  }
}
