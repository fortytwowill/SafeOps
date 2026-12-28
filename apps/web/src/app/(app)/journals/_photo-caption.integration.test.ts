import { randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { createClient, withTenant } from '@beaconhs/db'
import {
  attachments,
  journalEntries,
  journalEntryPhotos,
  storageObjectDeletionOutbox,
  tenants,
  users,
} from '@beaconhs/db/schema'
import type { RequestContext } from '@beaconhs/tenant'

const mocks = vi.hoisted(() => ({ ctx: null as unknown, enqueue: vi.fn(), describe: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/auth', () => ({ requireRequestContext: async () => mocks.ctx }))
vi.mock('@/lib/audit', () => ({ recordAudit: vi.fn(), recordAuditInTransaction: vi.fn() }))
vi.mock('@/lib/ai-config', () => ({ getTenantAiConfig: async () => ({}) }))
vi.mock('@beaconhs/ai', async (original) => ({
  ...(await original<object>()),
  describePhoto: mocks.describe,
}))
vi.mock('@beaconhs/storage', async (original) => ({
  ...(await original<object>()),
  headObject: async () => ({ contentLength: 3 }),
  getObject: async () => Buffer.from('jpg'),
}))
import { describeJournalPhoto } from './_actions'

for (const url of [process.env.DATABASE_URL, process.env.SUPERADMIN_DATABASE_URL]) {
  if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname))
    throw new Error('This test requires an isolated localhost database')
}
const app = createClient({ url: process.env.DATABASE_URL })
const admin = createClient({ url: process.env.SUPERADMIN_DATABASE_URL })
const tenantId = randomUUID()
const userId = randomUUID()

beforeAll(async () => {
  await admin.db.insert(tenants).values({ id: tenantId, slug: tenantId, name: 'Journals' })
  await admin.db.insert(users).values({ id: userId, name: 'U', email: `${userId}@example.com` })
  mocks.ctx = {
    tenantId,
    userId,
    membership: null,
    isSuperAdmin: true,
    permissions: new Set(['*']),
    scopes: [],
    timezone: 'UTC',
    locale: 'en',
    defaultLocale: 'en',
    db: (run: Parameters<RequestContext['db']>[0]) => withTenant(app.db, tenantId, run),
  }
})
afterAll(async () => {
  // Deleting a file queues its stored object for removal, which needs the tenant's scope.
  await withTenant(app.db, tenantId, async (tx) => {
    await tx.delete(attachments)
    await tx.delete(storageObjectDeletionOutbox)
  })
  await admin.db.delete(tenants).where(eq(tenants.id, tenantId))
  await admin.db.delete(users).where(eq(users.id, userId))
  await Promise.all([app.sql.end(), admin.sql.end()])
})

it('does not caption a photo of an entry that was submitted during the model call', async () => {
  const [entry] = await admin.db
    .insert(journalEntries)
    .values({ tenantId, reference: 'J-1', entryDate: '2026-12-01' })
    .returning()
  const [file] = await admin.db
    .insert(attachments)
    .values({
      tenantId,
      r2Key: `t/${tenantId}/a.jpg`,
      filename: 'a.jpg',
      contentType: 'image/jpeg',
      kind: 'image',
      sizeBytes: 3,
    })
    .returning()
  const [photo] = await admin.db
    .insert(journalEntryPhotos)
    .values({ tenantId, entryId: entry!.id, attachmentId: file!.id })
    .returning()
  const caption = async () =>
    (
      await admin.db.select().from(journalEntryPhotos).where(eq(journalEntryPhotos.id, photo!.id))
    )[0]!.caption

  mocks.describe.mockResolvedValue({ caption: 'Draft caption' })
  expect(await describeJournalPhoto(photo!.id)).toEqual({ ok: true, caption: 'Draft caption' })
  expect(await caption()).toBe('Draft caption')

  mocks.describe.mockImplementation(async () => {
    await admin.db
      .update(journalEntries)
      .set({ status: 'submitted' })
      .where(eq(journalEntries.id, entry!.id))
    return { caption: 'Late caption' }
  })
  expect(await describeJournalPhoto(photo!.id)).toMatchObject({ ok: false })
  expect(await caption()).toBe('Draft caption')
})
