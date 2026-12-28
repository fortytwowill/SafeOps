import { and, eq, notInArray } from 'drizzle-orm'
import type { Database } from '@beaconhs/db'
import { briefRunDeliveries, briefRuns, reportRunDeliveries, reportRuns } from '@beaconhs/db/schema'

export type RunKind = 'report' | 'brief'

export const runTables = (kind: RunKind) =>
  kind === 'report'
    ? { ledger: reportRunDeliveries, runs: reportRuns }
    : { ledger: briefRunDeliveries, runs: briefRuns }

/**
 * Make the unsent deliveries of a run match its current recipients. A retry
 * resolves the recipients again, so someone removed since the first attempt
 * must lose the row that attempt wrote.
 */
export async function syncRunDeliveries(
  tx: Database,
  kind: RunKind,
  run: { tenantId: string; runId: string; emails: string[] },
) {
  const { ledger } = runTables(kind)
  const { tenantId, runId, emails } = run
  const ofRun = and(eq(ledger.runId, runId), eq(ledger.tenantId, tenantId))
  await tx
    .delete(ledger)
    .where(
      and(
        ofRun,
        eq(ledger.status, 'queued'),
        emails.length > 0 ? notInArray(ledger.recipientEmail, emails) : undefined,
      ),
    )
  if (emails.length > 0)
    await tx
      .insert(ledger)
      .values(emails.map((recipientEmail) => ({ tenantId, runId, recipientEmail })))
      .onConflictDoNothing({ target: [ledger.runId, ledger.recipientEmail] })
  return tx.select().from(ledger).where(ofRun)
}

/** Set the run's terminal status once no delivery is still pending. */
export async function finishRunIfDelivered(
  tx: Database,
  kind: RunKind,
  runId: string,
): Promise<void> {
  const { ledger, runs } = runTables(kind)
  // Serialize completion for this run. Concurrent deliveries can each see
  // the other's old status until one transaction commits. Read the ledger
  // in a separate statement after taking the lock so the last writer sees
  // outcomes committed by the preceding transactions.
  await tx.select({ id: runs.id }).from(runs).where(eq(runs.id, runId)).for('no key update')

  const deliveries = await tx
    .select({ status: ledger.status, error: ledger.error })
    .from(ledger)
    .where(eq(ledger.runId, runId))
  if (deliveries.some((row) => row.status === 'queued' || row.status === 'enqueued')) return

  const failures = deliveries.filter((row) => row.status === 'failed')
  await tx
    .update(runs)
    .set(
      failures.length > 0
        ? {
            status: 'failed',
            error: `${failures.length} email delivery attempt(s) failed: ${failures
              .map((row) => row.error)
              .filter(Boolean)
              .join('; ')}`,
            finishedAt: new Date(),
          }
        : { status: 'succeeded', error: null, finishedAt: new Date() },
    )
    .where(eq(runs.id, runId))
}
