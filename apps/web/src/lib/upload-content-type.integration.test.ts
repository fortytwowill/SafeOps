import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import type { RequestContext } from '@beaconhs/tenant'

let current: RequestContext
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/auth', () => ({ requireRequestContext: async () => current }))
const store = vi.hoisted(() => ({ objects: new Map<string, StoredObject>() }))
type StoredObject = {
  body: Buffer
  contentType: string
  contentDisposition?: string
  metadata: Record<string, string>
  etag: string
}
vi.mock('@beaconhs/storage', async (original) => ({
  ...(await original<typeof import('@beaconhs/storage')>()),
  ensureBucket: async () => undefined,
  presignPut: async (args: { key: string; contentType: string; uploadToken: string }) => {
    store.objects.set(args.key, {
      body: Buffer.from('%PDF-1.7'),
      contentType: args.contentType,
      metadata: { 'upload-token': args.uploadToken },
      etag: '"v1"',
    })
    return 'https://storage.test/put'
  },
  headObject: async ({ key }: { key: string }) => {
    const object = store.objects.get(key)
    return object ? { ...object, contentLength: object.body.length } : null
  },
  getObjectRange: async ({ key }: { key: string }) => store.objects.get(key)!.body,
  promoteObject: async (args: {
    sourceKey: string
    destinationKey: string
    contentType: string
    contentDisposition: string
  }) => {
    store.objects.set(args.destinationKey, { ...store.objects.get(args.sourceKey)!, ...args })
  },
  deleteObject: async ({ key }: { key: string }) => void store.objects.delete(key),
}))

import { eq } from 'drizzle-orm'
import { createClient, withTenant } from '@beaconhs/db'
import {
  attachments,
  attachmentUploadReservations,
  storageObjectDeletionOutbox,
  tenants,
  tenantUsers,
  users,
} from '@beaconhs/db/schema'
import { finalizeUpload, requestUpload } from './uploads'

const url = process.env.DATABASE_URL
const adminUrl = process.env.SUPERADMIN_DATABASE_URL
for (const value of [url, adminUrl]) {
  if (!value || !['localhost', '127.0.0.1', '::1', '[::1]'].includes(new URL(value).hostname))
    throw new Error('This test requires an isolated localhost database')
}
const app = createClient({ url, max: 8 })
const admin = createClient({ url: adminUrl, max: 2 })
const tenantId = randomUUID()
const userId = randomUUID()
const membershipId = randomUUID()

function as(...permissions: string[]): RequestContext {
  current = {
    tenantId,
    userId,
    membership: { id: membershipId, displayName: 'Member' },
    personId: null,
    isSuperAdmin: false,
    permissions: new Set(permissions),
    scopes: [],
    timezone: 'America/Toronto',
    locale: 'en',
    defaultLocale: 'en',
    enabledLocales: ['en'],
    localeOverride: null,
    db: (run) => withTenant(app.db, tenantId, run),
  }
  return current
}

beforeAll(async () => {
  await admin.db.insert(tenants).values({ id: tenantId, slug: tenantId, name: 'Test' })
  await admin.db.insert(users).values({ id: userId, name: 'U', email: `${userId}@example.com` })
  await admin.db.insert(tenantUsers).values({ id: membershipId, tenantId, userId })
})
afterAll(async () => {
  try {
    // Deleting a file queues its stored object for removal, which needs the tenant's scope.
    await withTenant(app.db, tenantId, async (tx) => {
      await tx.delete(attachments)
      await tx.delete(storageObjectDeletionOutbox)
    })
    await admin.db.delete(tenants).where(eq(tenants.id, tenantId))
    await admin.db.delete(users).where(eq(users.id, userId))
  } finally {
    await app.sql.end()
    await admin.sql.end()
  }
})

const request = (contentType: string) =>
  requestUpload({ kind: 'document', filename: 'a.pdf', contentType, sizeBytes: 8 })

it('refuses a content type that hides a second type after a comma', async () => {
  as()
  for (const contentType of [
    'application/pdf;,text/html',
    'application/pdf,text/html',
    'application/pdf; name="a", text/html',
  ])
    expect(await request(contentType)).toMatchObject({ ok: false })
  expect(store.objects.size).toBe(0)
})

it('stores and serves only the type that was checked', async () => {
  as()
  const reserved = await request('Application/PDF; charset=x')
  if (!reserved.ok) throw new Error(reserved.error)
  const done = await finalizeUpload({ uploadId: reserved.uploadId })
  if (!done.ok) throw new Error(done.error)
  expect(done.contentType).toBe('application/pdf')
  const [row] = await admin.db
    .select()
    .from(attachments)
    .where(eq(attachments.id, done.attachmentId))
  expect(row!.contentType).toBe('application/pdf')
  expect(store.objects.get(row!.r2Key)).toMatchObject({
    contentType: 'application/pdf',
    contentDisposition: 'inline',
  })
})

it('keeps the pending upload limit when many requests arrive together', async () => {
  as()
  await admin.db
    .delete(attachmentUploadReservations)
    .where(eq(attachmentUploadReservations.tenantId, tenantId))
  const results = await Promise.all(Array.from({ length: 40 }, () => request('application/pdf')))
  expect(results.filter((result) => result.ok)).toHaveLength(25)
})
