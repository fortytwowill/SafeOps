import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { RequestContext } from '@beaconhs/tenant'
const auth = vi.hoisted(() => ({ context: null as RequestContext | null }))
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/auth', () => ({ requireRequestContext: async () => auth.context }))
vi.mock('@beaconhs/jobs/web-push', () => ({
  validateWebPushSubscriptionForPersistence: async (subscription: unknown) => subscription,
  validateWebPushSubscription: (subscription: unknown) => subscription,
  vapidDetailsFromEnv: () => ({}),
  sendWebPushNotification: async () => undefined,
}))
import { eq } from 'drizzle-orm'
import QRCode from 'qrcode'
import { openText } from '@beaconhs/crypto'
import { createClient, sealStoredTokens, withTenant } from '@beaconhs/db'
import {
  people,
  tenants,
  tenantUsers,
  trainingCertificates,
  trainingCourses,
  trainingRecords,
  users,
  webpushSubscriptions,
} from '@beaconhs/db/schema'
import { issueTrainingCertificate } from '@beaconhs/forms-pdf'
import {
  savePushSubscription,
  sendTestPush,
} from '@/app/(app)/notifications/preferences/push-actions'
import { replaceBadgeLink } from '@/app/(app)/people/_actions/people'
import VerifyPage from '@/app/verify/[token]/page'
import VerifyPersonPage from '@/app/verify/person/[token]/page'
import { appBaseUrl } from '@/lib/app-base-url'
import { renderPersonBadgePreview } from '@/lib/person-badge'

const url = process.env.DATABASE_URL,
  adminUrl = process.env.SUPERADMIN_DATABASE_URL
for (const value of [url, adminUrl]) {
  if (!value || !['localhost', '127.0.0.1'].includes(new URL(value).hostname))
    throw new Error('Sealed token tests require an isolated localhost database')
}
const app = createClient({ url, max: 2 }),
  admin = createClient({ url: adminUrl, max: 2 })
const tenantId = randomUUID(),
  userId = randomUUID(),
  personId = randomUUID(),
  courseId = randomUUID(),
  recordId = randomUUID(),
  secondRecordId = randomUUID()
// The formats issued before sealing.
const badgeToken = randomUUID().replaceAll('-', '')
const verifyToken = `record_${randomUUID().replaceAll('-', '')}`
const pushKeys = { p256dh: 'legacy-p256dh', auth: 'legacy-auth' }

// The public pages take no session; their output holds the name of whoever was found.
const page = async (component: typeof VerifyPage, token: string) =>
  JSON.stringify(await component({ params: Promise.resolve({ token }) }))
const storedBadge = async () =>
  (await admin.db.select().from(people).where(eq(people.id, personId)))[0]!
const storedCertificate = async (id: string) =>
  (
    await admin.db.select().from(trainingCertificates).where(eq(trainingCertificates.recordId, id))
  )[0]!

beforeAll(async () => {
  await admin.db.insert(tenants).values({ id: tenantId, slug: tenantId, name: 'Sealed' })
  await admin.db
    .insert(users)
    .values({ id: userId, name: 'Person', email: `${userId}@example.test` })
  await admin.db.insert(tenantUsers).values({ tenantId, userId, status: 'active' })
  await admin.db
    .insert(people)
    .values({ id: personId, tenantId, firstName: 'Printed', lastName: 'Badge', badgeToken })
  await admin.db
    .insert(trainingCourses)
    .values({ id: courseId, tenantId, name: 'Course', code: 'SEAL', deliveryType: 'classroom' })
  await admin.db.insert(trainingRecords).values(
    [recordId, secondRecordId].map((id) => ({
      id,
      tenantId,
      personId,
      courseId,
      completedOn: '2026-01-01',
      source: 'class' as const,
    })),
  )
  await admin.db.insert(trainingCertificates).values({ tenantId, recordId, verifyToken })
  await admin.db.insert(webpushSubscriptions).values({
    tenantId,
    userId,
    endpoint: `https://push.example.test/${userId}`,
    ...pushKeys,
  })
  auth.context = {
    tenantId,
    userId,
    locale: 'en',
    isSuperAdmin: false,
    permissions: new Set(['*', 'admin.org.manage']),
    scopes: [],
    db: ((run) => withTenant(app.db, tenantId, run)) as RequestContext['db'],
  } as unknown as RequestContext
})
afterAll(async () => {
  try {
    await admin.db.delete(tenants).where(eq(tenants.id, tenantId))
    await admin.db.delete(users).where(eq(users.id, userId))
  } finally {
    await app.sql.end()
    await admin.sql.end()
  }
})

describe('sealed bearer tokens', () => {
  it('resolves a printed URL before its row is sealed', async () => {
    expect(await page(VerifyPage, verifyToken)).toContain('Printed Badge')
    expect(await page(VerifyPersonPage, badgeToken)).toContain('Printed')
  })

  it('seals stored values without breaking printed URLs', async () => {
    await sealStoredTokens(admin.db)

    const person = await storedBadge()
    const certificate = await storedCertificate(recordId)
    const [push] = await admin.db
      .select()
      .from(webpushSubscriptions)
      .where(eq(webpushSubscriptions.userId, userId))
    for (const [stored, plain] of [
      [person.badgeToken!, badgeToken],
      [certificate.verifyToken, verifyToken],
      [push!.p256dh, pushKeys.p256dh],
      [push!.auth, pushKeys.auth],
    ] as const) {
      expect(stored).not.toContain(plain)
      expect(openText(stored)).toBe(plain)
    }
    expect(await page(VerifyPage, verifyToken)).toContain('Printed Badge')
    expect(await page(VerifyPersonPage, badgeToken)).toContain('Printed')
    // What a database copy holds is not itself a usable token.
    expect(await page(VerifyPage, certificate.verifyToken)).not.toContain('Printed Badge')
    expect(await page(VerifyPersonPage, person.badgeToken!)).not.toContain('Printed')

    await sealStoredTokens(admin.db)
    expect((await storedBadge()).badgeToken).toBe(person.badgeToken)
  })

  it('reprints a badge with the same QR code', async () => {
    const preview = await renderPersonBadgePreview(auth.context!, personId)
    const printed = await QRCode.toDataURL(`${appBaseUrl()}/verify/person/${badgeToken}`, {
      errorCorrectionLevel: 'M',
      margin: 2,
      scale: 8,
      color: { dark: '#0f172a', light: '#ffffff' },
    })
    expect(preview!.frontHtml + preview!.backHtml).toContain(printed)
  })

  it('stops the link of the printed badges when a manager replaces it', async () => {
    const before = openText((await storedBadge()).badgeToken!)!
    expect(await page(VerifyPersonPage, before)).toContain('Printed')

    expect(await replaceBadgeLink(personId)).toEqual({ ok: true })
    expect(await page(VerifyPersonPage, before)).not.toContain('Printed')

    await renderPersonBadgePreview(auth.context!, personId)
    const after = openText((await storedBadge()).badgeToken!)!
    expect(after).not.toBe(before)
    expect(await page(VerifyPersonPage, after)).toContain('Printed')
  })

  it('issues new certificates and push subscriptions sealed', async () => {
    await withTenant(app.db, tenantId, (tx) =>
      issueTrainingCertificate(tx, { tenantId, recordId: secondRecordId }),
    )
    const issued = await storedCertificate(secondRecordId)
    expect(issued.verifyToken).toMatch(/^sealed:v1:/)
    expect(await page(VerifyPage, openText(issued.verifyToken))).toContain('Printed Badge')

    const endpoint = `https://push.example.test/new/${userId}`
    expect(await savePushSubscription({ endpoint, p256dh: 'new-key', auth: 'new-auth' })).toEqual({
      ok: true,
    })
    const [saved] = await admin.db
      .select()
      .from(webpushSubscriptions)
      .where(eq(webpushSubscriptions.endpoint, endpoint))
    expect([openText(saved!.p256dh), openText(saved!.auth)]).toEqual(['new-key', 'new-auth'])
    expect(saved!.auth).toMatch(/^sealed:v1:/)
  })
  it('keeps a subscription whose keys cannot be opened', async () => {
    const endpoint = `https://push.example.test/unreadable/${userId}`
    const sealed = 'sealed:v1:bm9uY2U=.Y2lwaGVy'
    await admin.db
      .insert(webpushSubscriptions)
      .values({ tenantId, userId, endpoint, p256dh: sealed, auth: sealed })

    await expect(sendTestPush()).rejects.toThrow('DATA_ENCRYPTION_KEY')
    expect(
      await admin.db
        .select({ endpoint: webpushSubscriptions.endpoint })
        .from(webpushSubscriptions)
        .where(eq(webpushSubscriptions.endpoint, endpoint)),
    ).toHaveLength(1)
  })
})
