// Digest scan (Phase 2 routing). For tenants on digest mode, once at their
// configured hour (daily, or Mondays for weekly), gather each user's UNREAD
// in-app notifications from the period and send a single summary email — instead
// of one email per alert. The notify worker holds non-critical emails back when
// digest mode is on, so this is where they actually go out.

import {
  and,
  asc,
  count,
  eq,
  gt,
  gte,
  inArray,
  isNull,
  lte,
  notExists,
  notInArray,
  sql,
} from 'drizzle-orm'
import { createHash } from 'node:crypto'
import { activeTenantsWhere, db, withSuperAdmin, withTenant } from '@beaconhs/db'
import {
  notificationPreferences,
  notifications,
  tenantNotificationPolicy,
  tenantNotificationSettings,
  tenants,
  tenantUsers,
  users,
} from '@beaconhs/db/schema'
import { enqueueEmail } from '@beaconhs/jobs'
import { createSystemTranslator } from '@beaconhs/i18n/messages'
import { recipientLocales } from '@beaconhs/tenant/recipient-locale'
import { appBaseUrl } from './app-base-url'
import { escapeHtml } from './escape-html'

type DigestScanResult = { tenants: number; emails: number }
const RECIPIENT_PAGE_SIZE = 200
const MAX_ITEMS_PER_DIGEST = 50

export async function scanDigests(scheduledFor: Date = new Date()): Promise<DigestScanResult> {
  const result: DigestScanResult = { tenants: 0, emails: 0 }
  const now = scheduledFor
  const hour = now.getUTCHours()
  const isMonday = now.getUTCDay() === 1
  const appUrl = appBaseUrl()
  const tenantRows = await withSuperAdmin(db, (tx) =>
    tx.select({ id: tenants.id }).from(tenants).where(activeTenantsWhere()),
  )

  for (const t of tenantRows) {
    await withTenant(db, t.id, async (tx) => {
      const [pol] = await tx
        .select({
          remindersEnabled: tenantNotificationPolicy.remindersEnabled,
          equipmentRemindersEnabled: tenantNotificationPolicy.equipmentRemindersEnabled,
          digestMode: tenantNotificationPolicy.digestMode,
          digestHourUtc: tenantNotificationPolicy.digestHourUtc,
        })
        .from(tenantNotificationPolicy)
        .where(eq(tenantNotificationPolicy.tenantId, t.id))
        .limit(1)
      if (!pol || pol.digestMode === 'off' || pol.digestHourUtc !== hour) return
      if (pol.digestMode === 'weekly' && !isMonday) return
      const settings = await tx
        .select({
          category: tenantNotificationSettings.category,
          enabled: tenantNotificationSettings.enabled,
          channels: tenantNotificationSettings.channels,
        })
        .from(tenantNotificationSettings)
        .where(eq(tenantNotificationSettings.tenantId, t.id))
      // The same rules as an immediate email; see the notify worker.
      const disabledCategories = settings
        .filter(
          (row) => !row.enabled || (row.channels.length > 0 && !row.channels.includes('email')),
        )
        .map((row) => row.category)
      if (!pol.remindersEnabled) disabledCategories.push('compliance')
      const categoryFilter = and(
        disabledCategories.length
          ? notInArray(notifications.category, disabledCategories)
          : undefined,
        pol.equipmentRemindersEnabled === false
          ? notInArray(notifications.type, ['equipment.maintenance_due', 'equipment.reminder_due'])
          : undefined,
        notExists(
          tx
            .select({ one: sql`1` })
            .from(notificationPreferences)
            .where(
              and(
                eq(notificationPreferences.tenantId, notifications.tenantId),
                eq(notificationPreferences.userId, notifications.userId),
                eq(notificationPreferences.category, notifications.category),
                eq(notificationPreferences.channel, 'email'),
                eq(notificationPreferences.enabled, false),
              ),
            ),
        ),
      )
      result.tenants += 1

      const sinceHours = pol.digestMode === 'weekly' ? 168 : 24
      const windowEnd = now
      const windowStart = new Date(windowEnd.getTime() - sinceHours * 60 * 60 * 1_000)
      let afterUserId: string | undefined
      while (true) {
        const recipients = await tx
          .select({
            userId: notifications.userId,
            email: users.email,
            total: count(notifications.id),
          })
          .from(notifications)
          .innerJoin(
            tenantUsers,
            and(
              eq(tenantUsers.tenantId, notifications.tenantId),
              eq(tenantUsers.userId, notifications.userId),
              eq(tenantUsers.status, 'active'),
            ),
          )
          .innerJoin(users, eq(users.id, notifications.userId))
          .where(
            and(
              eq(notifications.tenantId, t.id),
              isNull(notifications.readAt),
              categoryFilter,
              eq(notifications.isCritical, false),
              sql`coalesce(${notifications.data}->>'delivery', '') <> 'immediate'`,
              gte(notifications.occurredAt, windowStart),
              lte(notifications.occurredAt, windowEnd),
              afterUserId ? gt(notifications.userId, afterUserId) : undefined,
            ),
          )
          .groupBy(notifications.userId, users.email)
          .orderBy(asc(notifications.userId))
          .limit(RECIPIENT_PAGE_SIZE)
        if (recipients.length === 0) break

        const recipientIds = recipients.map((recipient) => recipient.userId)
        const locales = await recipientLocales(tx, t.id, recipientIds)
        const ranked = tx
          .select({
            userId: notifications.userId,
            title: notifications.title,
            category: notifications.category,
            type: notifications.type,
            linkPath: notifications.linkPath,
            rank: sql<number>`row_number() over (
              partition by ${notifications.userId}
              order by ${notifications.occurredAt} desc, ${notifications.id} desc
            )`.as('digest_rank'),
          })
          .from(notifications)
          .where(
            and(
              eq(notifications.tenantId, t.id),
              inArray(notifications.userId, recipientIds),
              isNull(notifications.readAt),
              categoryFilter,
              eq(notifications.isCritical, false),
              sql`coalesce(${notifications.data}->>'delivery', '') <> 'immediate'`,
              gte(notifications.occurredAt, windowStart),
              lte(notifications.occurredAt, windowEnd),
            ),
          )
          .as('ranked_digest_notifications')
        const itemRows = await tx
          .select({
            userId: ranked.userId,
            title: ranked.title,
            category: ranked.category,
            type: ranked.type,
            linkPath: ranked.linkPath,
          })
          .from(ranked)
          .where(lte(ranked.rank, MAX_ITEMS_PER_DIGEST))
          .orderBy(asc(ranked.userId), asc(ranked.rank))
        const byUser = new Map<string, typeof itemRows>()
        for (const item of itemRows) {
          const items = byUser.get(item.userId) ?? []
          items.push(item)
          byUser.set(item.userId, items)
        }

        for (const { userId, email, total } of recipients) {
          const items = byUser.get(userId) ?? []
          if (items.length === 0) continue
          const tr = createSystemTranslator(locales.get(userId) ?? 'en')
          const list = items
            .map(
              (i) =>
                `<li>${escapeHtml(i.title)}${i.linkPath ? ` — <a href="${escapeHtml(`${appUrl}${i.linkPath}`)}">${escapeHtml(tr('open'))}</a>` : ''}</li>`,
            )
            .join('')
          const subject = tr('Your {value0} summary — {value1} {value2}', {
            value0: tr(pol.digestMode),
            value1: total,
            value2: tr(total === 1 ? 'update' : 'updates'),
          })
          const period = `${pol.digestMode}|${now.toISOString().slice(0, 13)}`
          const jobId = `digest-email|${createHash('sha256')
            .update(`${t.id}\0${email.toLowerCase()}\0${period}`)
            .digest('hex')}`
          const omitted = total - items.length
          const more = tr('Showing the newest {value0} updates.', { value0: items.length })
          const moreHtml = omitted > 0 ? `<p>${escapeHtml(more)}</p>` : ''
          const moreText = omitted > 0 ? `\n${more}` : ''
          await enqueueEmail(
            {
              to: email,
              subject,
              html: `<p>${escapeHtml(tr(total === 1 ? '{value0} unread notification' : '{value0} unread notifications', { value0: total }))}:</p>${moreHtml}<ul>${list}</ul>`,
              text: `${items.map((i) => `• ${i.title}`).join('\n')}${moreText}`,
              meta: {
                tenantId: t.id,
                category: 'digest',
                equipmentMaintenanceReminder: items.some((item) =>
                  ['equipment.maintenance_due', 'equipment.reminder_due'].includes(item.type),
                ),
                automaticNotification: true,
                notificationCategories: [...new Set(items.map((item) => item.category))],
              },
            },
            { jobId },
          )
          result.emails += 1
        }

        afterUserId = recipients.at(-1)!.userId
        if (recipients.length < RECIPIENT_PAGE_SIZE) break
      }
    })
  }
  return result
}
