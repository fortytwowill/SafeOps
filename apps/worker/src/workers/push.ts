import { isNotificationCategoryEnabled } from '@beaconhs/events'
import type { Job } from 'bullmq'
import { and, eq } from 'drizzle-orm'
import { db, withTenant } from '@beaconhs/db'
import { webpushSubscriptions } from '@beaconhs/db/schema'
import { openText } from '@beaconhs/crypto'
import {
  assertPushJobData,
  sendWebPushNotification,
  validateWebPushSubscription,
  vapidDetailsFromEnv,
  type PushJobData,
} from '@beaconhs/jobs'

const vapid = vapidDetailsFromEnv()

export async function processPush(job: Job<PushJobData>): Promise<void> {
  const data = job.data
  assertPushJobData(data)
  const subscription = await withTenant(db, data.tenantId, async (tx) => {
    if (!(await isNotificationCategoryEnabled(tx, data.tenantId, data.category))) return null
    const [row] = await tx
      .select()
      .from(webpushSubscriptions)
      .where(
        and(
          eq(webpushSubscriptions.id, data.subscriptionId),
          eq(webpushSubscriptions.tenantId, data.tenantId),
          eq(webpushSubscriptions.userId, data.userId),
        ),
      )
      .limit(1)
    return row ?? null
  })
  if (!subscription) return
  if (!vapid) {
    throw new Error(
      'Web Push is enabled but VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY and VAPID_SUBJECT are not all configured',
    )
  }

  // Outside the try: a key that cannot open these is a fault to retry, not a
  // malformed subscription to delete.
  const keys = { p256dh: openText(subscription.p256dh), auth: openText(subscription.auth) }

  let validatedSubscription
  try {
    validatedSubscription = validateWebPushSubscription({
      endpoint: subscription.endpoint,
      keys,
    })
  } catch {
    // Persistence validation protects new rows. Prune malformed legacy rows
    // without burning all retry attempts on data that can never be delivered.
    await withTenant(db, data.tenantId, (tx) =>
      tx
        .delete(webpushSubscriptions)
        .where(
          and(
            eq(webpushSubscriptions.id, data.subscriptionId),
            eq(webpushSubscriptions.userId, data.userId),
          ),
        ),
    )
    return
  }

  try {
    await sendWebPushNotification({
      subscription: validatedSubscription,
      payload: { title: data.title, body: data.body, linkPath: data.linkPath },
      vapid,
    })
  } catch (error) {
    const statusCode = (error as { statusCode?: number }).statusCode
    if (statusCode === 404 || statusCode === 410) {
      await withTenant(db, data.tenantId, (tx) =>
        tx
          .delete(webpushSubscriptions)
          .where(
            and(
              eq(webpushSubscriptions.id, data.subscriptionId),
              eq(webpushSubscriptions.userId, data.userId),
            ),
          ),
      )
      return
    }
    throw error
  }
}
