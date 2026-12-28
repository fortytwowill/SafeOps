'use server'

// Per-device Web Push subscription registry. The browser creates the
// PushSubscription (endpoint + p256dh/auth keys) client-side after the user
// grants notification permission; these actions persist and remove it so the
// notify worker (apps/worker/src/workers/notify.ts) can fan pushes out to it.

import { and, desc, eq, inArray } from 'drizzle-orm'
import { z } from 'zod'
import { webpushSubscriptions } from '@beaconhs/db/schema'
import { openText, sealText } from '@beaconhs/crypto'
import {
  sendWebPushNotification,
  validateWebPushEndpoint,
  validateWebPushSubscription,
  validateWebPushSubscriptionForPersistence,
  vapidDetailsFromEnv,
} from '@beaconhs/jobs/web-push'
import { consumeRateLimit } from '@beaconhs/jobs/rate-limit'
import { assertNotImpersonating } from '@beaconhs/tenant'
import { requireRequestContext } from '@/lib/auth'
import { PRODUCT_NAME } from '@/lib/brand'
import { createSystemTranslator } from '@beaconhs/i18n/messages'

/** Every notification goes to each device, so forgotten ones make room for new ones. */
const MAX_DEVICES = 10
const TESTS_PER_MINUTE = 5

const SaveSchema = z.object({
  endpoint: z.string().url().max(2048),
  p256dh: z.string().min(1).max(256),
  auth: z.string().min(1).max(256),
  userAgent: z.string().max(512).optional(),
})

export async function savePushSubscription(input: unknown) {
  const ctx = await requireRequestContext()
  assertNotImpersonating(ctx, 'push notifications')
  const t = createSystemTranslator(ctx.locale)
  const parsed = SaveSchema.safeParse(input)
  if (!parsed.success) {
    return { ok: false as const, error: t('Invalid subscription payload.') }
  }
  const { userAgent } = parsed.data
  let subscription: Awaited<ReturnType<typeof validateWebPushSubscriptionForPersistence>>
  try {
    subscription = await validateWebPushSubscriptionForPersistence({
      endpoint: parsed.data.endpoint,
      keys: { p256dh: parsed.data.p256dh, auth: parsed.data.auth },
    })
  } catch {
    return { ok: false as const, error: t('Invalid subscription payload.') }
  }
  const { endpoint, keys } = subscription

  // The push endpoint is unique per browser (per VAPID key) and carries a
  // global unique index. Re-subscribing on the same device updates the keys
  // and re-points the row at the current user — last writer wins, since a
  // browser only ever has one live subscription.
  const sealed = { p256dh: sealText(keys.p256dh), auth: sealText(keys.auth) }
  try {
    await ctx.db(async (tx) => {
      await tx
        .insert(webpushSubscriptions)
        .values({
          tenantId: ctx.tenantId,
          userId: ctx.userId,
          endpoint,
          ...sealed,
          userAgent,
        })
        .onConflictDoUpdate({
          target: webpushSubscriptions.endpoint,
          set: {
            tenantId: ctx.tenantId,
            userId: ctx.userId,
            ...sealed,
            userAgent,
            updatedAt: new Date(),
          },
        })
      const forgotten = await tx
        .select({ id: webpushSubscriptions.id })
        .from(webpushSubscriptions)
        .where(eq(webpushSubscriptions.userId, ctx.userId))
        .orderBy(desc(webpushSubscriptions.updatedAt))
        .offset(MAX_DEVICES)
      if (forgotten.length > 0) {
        await tx.delete(webpushSubscriptions).where(
          inArray(
            webpushSubscriptions.id,
            forgotten.map((device) => device.id),
          ),
        )
      }
    })
  } catch {
    console.warn('[push] failed to save subscription')
    return { ok: false as const, error: 'Could not save the subscription.' }
  }

  return { ok: true as const }
}

/** Whether the server still delivers to this browser. A password reset removes the row. */
export async function isPushSubscriptionSaved(input: unknown): Promise<boolean> {
  const ctx = await requireRequestContext()
  const parsed = RemoveSchema.safeParse(input)
  if (!parsed.success) return false
  let endpoint: string
  try {
    endpoint = validateWebPushEndpoint(parsed.data.endpoint)
  } catch {
    return false
  }
  const rows = await ctx.db((tx) =>
    tx
      .select({ id: webpushSubscriptions.id })
      .from(webpushSubscriptions)
      .where(
        and(
          eq(webpushSubscriptions.endpoint, endpoint),
          eq(webpushSubscriptions.userId, ctx.userId),
        ),
      )
      .limit(1),
  )
  return rows.length > 0
}

const RemoveSchema = z.object({ endpoint: z.string().url().max(2048) })

export async function removePushSubscription(input: unknown) {
  const ctx = await requireRequestContext()
  assertNotImpersonating(ctx, 'push notifications')
  const parsed = RemoveSchema.safeParse(input)
  if (!parsed.success) {
    return { ok: false as const, error: 'Invalid endpoint.' }
  }
  let endpoint: string
  try {
    // Do not require a live DNS lookup to remove an old/dead subscription.
    endpoint = validateWebPushEndpoint(parsed.data.endpoint)
  } catch {
    return { ok: false as const, error: 'Invalid endpoint.' }
  }
  await ctx.db((tx) =>
    tx
      .delete(webpushSubscriptions)
      .where(
        and(
          eq(webpushSubscriptions.endpoint, endpoint),
          eq(webpushSubscriptions.userId, ctx.userId),
        ),
      ),
  )
  return { ok: true as const }
}

/**
 * Fire a one-off push to all of the caller's subscribed devices so they can
 * confirm enrolment works — sent directly (not via the notify queue) so the
 * result is synchronous and leaves no inbox/email trace. Dead endpoints are
 * pruned on 404/410, mirroring the worker.
 */
export async function sendTestPush() {
  const ctx = await requireRequestContext()
  assertNotImpersonating(ctx, 'push notifications')
  const t = createSystemTranslator(ctx.locale)
  const vapid = vapidDetailsFromEnv()
  if (!vapid) {
    return { ok: false as const, error: t('Push is not configured on this server.') }
  }

  const { allowed } = await consumeRateLimit({
    key: `push-test:${ctx.tenantId}:${ctx.userId}`,
    limit: TESTS_PER_MINUTE,
    windowSeconds: 60,
  })
  if (!allowed) {
    return { ok: false as const, error: t('Too many test notifications. Try again in a minute.') }
  }

  const subs = await ctx.db((tx) =>
    tx.select().from(webpushSubscriptions).where(eq(webpushSubscriptions.userId, ctx.userId)),
  )
  if (subs.length === 0) {
    return { ok: false as const, error: t('No subscribed devices found. Enable push first.') }
  }

  const payload = {
    title: t('{value0} test', { value0: PRODUCT_NAME }),
    body: t('Push notifications are working on this device.'),
    linkPath: '/notifications/preferences',
  }

  let sent = 0
  let removed = 0
  for (const sub of subs) {
    // Outside the try: a key that cannot open these must not delete the device.
    const keys = { p256dh: openText(sub.p256dh), auth: openText(sub.auth) }
    let subscription
    try {
      subscription = validateWebPushSubscription({ endpoint: sub.endpoint, keys })
    } catch {
      await ctx.db((tx) =>
        tx.delete(webpushSubscriptions).where(eq(webpushSubscriptions.id, sub.id)),
      )
      removed++
      continue
    }
    try {
      await sendWebPushNotification({
        subscription,
        payload,
        vapid,
      })
      sent++
    } catch (err) {
      const statusCode = (err as { statusCode?: number }).statusCode
      if (statusCode === 404 || statusCode === 410) {
        await ctx.db((tx) =>
          tx.delete(webpushSubscriptions).where(eq(webpushSubscriptions.id, sub.id)),
        )
        removed++
      } else {
        console.warn('[push] test send failed')
      }
    }
  }

  if (sent === 0) {
    return {
      ok: false as const,
      error:
        removed > 0
          ? 'Your subscription expired. Turn push off and on again.'
          : 'Could not deliver the test push.',
    }
  }
  return { ok: true as const, sent }
}
