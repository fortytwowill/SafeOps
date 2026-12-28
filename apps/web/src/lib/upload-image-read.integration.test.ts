import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import type { RequestContext } from '@beaconhs/tenant'

let current: RequestContext
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/auth', () => ({ requireRequestContext: async () => current }))
const store = vi.hoisted(() => ({
  objects: new Map<string, StoredObject>(),
  png: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  swap: false,
  reads: [] as { end: number; ifMatch?: string }[],
}))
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
      body: store.png,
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
  getObject: async () => {
    throw new Error('Unbounded read')
  },
  getObjectRange: async (args: { key: string; start: number; end: number; ifMatch?: string }) => {
    store.reads.push(args)
    const object = store.objects.get(args.key)!
    if (args.ifMatch !== object.etag) throw new Error('PreconditionFailed')
    const bytes = object.body.subarray(args.start, args.end + 1)
    // The uploader replaces the file as soon as its header was checked.
    if (store.reads.length === 1 && store.swap)
      store.objects.set(args.key, { ...object, body: Buffer.alloc(1_000_000), etag: '"v2"' })
    return bytes
  },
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

vi.mock('./image-upload-optimization', () => ({
  optimizeUploadedImage: async ({ body }: { body: Buffer }) => ({
    body,
    sizeBytes: body.length,
    contentType: 'image/png',
    filename: 'a.png',
    width: 1,
    height: 1,
    optimized: false,
  }),
}))

import { eq } from 'drizzle-orm'
import { createClient, withTenant } from '@beaconhs/db'
import {
  attachments,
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
const app = createClient({ url, max: 2 })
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

async function upload(swap: boolean) {
  as()
  store.reads.length = 0
  store.swap = swap
  const reserved = await requestUpload({
    kind: 'image',
    filename: 'a.png',
    contentType: 'image/png',
    sizeBytes: store.png.length,
  })
  if (!reserved.ok) throw new Error(reserved.error)
  return finalizeUpload({ uploadId: reserved.uploadId })
}

it('reads an image only up to its reserved size', async () => {
  expect(await upload(false)).toMatchObject({ ok: true, sizeBytes: store.png.length })
  expect(store.reads.at(-1)).toMatchObject({ end: store.png.length - 1, ifMatch: '"v1"' })
})

it('refuses an image that was replaced after its header was checked', async () => {
  expect(await upload(true)).toMatchObject({ ok: false })
})
