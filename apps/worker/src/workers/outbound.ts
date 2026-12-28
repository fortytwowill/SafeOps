import { DelayedError, type Job } from 'bullmq'
import { db, withTenant } from '@beaconhs/db'
import type { Database } from '@beaconhs/db'
import { dispatchOne } from '@beaconhs/integrations'
import { assertOutboundDispatchJob, type OutboundDispatchJob } from '@beaconhs/jobs'
import { freeSlot, takeSlot } from '@beaconhs/jobs/rate-limit'

const BUSY_RETRY_MS = 5_000
/** Longer than a delivery takes; only a crashed worker holds a record this long. */
const DELIVERY_SECONDS = 15 * 60

// Outbound automation worker. One job = one automation × one event. We rebuild a
// tenant-scoped ctx and run the shared dispatchOne (it delivers, reconciles the
// export ledger, and records status/last_error on the row). A delivery failure
// is returned as {ok:false}; we throw so BullMQ retries this single automation
// in isolation (exponential backoff). Idempotent destinations (SQL) reverse +
// re-post on retry; non-reversible ones with "only once per record" are guarded
// by the ledger.
export async function processOutboundDispatch(
  job: Job<OutboundDispatchJob>,
  token?: string,
): Promise<void> {
  assertOutboundDispatchJob(job.data)
  const { tenantId, automationId, event } = job.data
  const ctx = {
    tenantId,
    db: <T>(fn: (tx: Database) => Promise<T>) => withTenant(db, tenantId, fn),
  }
  // Two jobs for one record would read the same ledger and both deliver.
  const record = `outbound:${automationId}:${event.type}:${event.subjectId}`
  const slot = await takeSlot(record, { slots: 1, seconds: DELIVERY_SECONDS })
  if (!slot) {
    await job.moveToDelayed(Date.now() + BUSY_RETRY_MS, token)
    throw new DelayedError()
  }
  try {
    const res = await dispatchOne(ctx, automationId, event)
    if (!res.ok) throw new Error(res.error ?? 'Outbound delivery failed')
  } finally {
    // A failure here must not repeat a delivery that succeeded.
    await freeSlot(record, slot).catch((error: unknown) =>
      console.error('[outbound] delivery slot could not be freed', error),
    )
  }
}
