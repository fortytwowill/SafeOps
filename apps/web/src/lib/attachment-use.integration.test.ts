import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import type { RequestContext } from '@beaconhs/tenant'

const mocks = vi.hoisted(() => ({ context: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', () => ({ redirect: vi.fn() }))
vi.mock('@/lib/auth', () => ({ requireRequestContext: mocks.context }))

import { eq } from 'drizzle-orm'
import { createClient, withTenant } from '@beaconhs/db'
import {
  attachments,
  documents,
  equipmentItems,
  incidentAttachments,
  incidents,
  safeDistanceRecords,
  storageObjectDeletionOutbox,
  tenants,
  users,
} from '@beaconhs/db/schema'
import { DOCX_MIME_TYPE } from '@beaconhs/office/limits'
import { importDocumentMaster } from '@/app/(app)/documents/[id]/_master-actions'
import { attachEquipmentFile, deleteEquipmentFile } from '@/app/(app)/equipment/[id]/_file-actions'

const url = process.env.DATABASE_URL
const adminUrl = process.env.SUPERADMIN_DATABASE_URL
for (const value of [url, adminUrl]) {
  if (!value || !['localhost', '127.0.0.1'].includes(new URL(value).hostname))
    throw new Error('Shared file tests require an isolated localhost database')
}
const app = createClient({ url, max: 2 })
const admin = createClient({ url: adminUrl, max: 2 })
const tenantId = randomUUID()
const userId = randomUUID()
const incidentId = randomUUID()
const documentId = randomUUID()
const itemId = randomUUID()
const db: RequestContext['db'] = (run) => withTenant(app.db, tenantId, run)
const SHARED = 'Another record uses this file'

async function file(exif: Record<string, unknown> = {}) {
  const id = randomUUID()
  await admin.db.insert(attachments).values({
    id,
    tenantId,
    uploadedBy: userId,
    kind: 'document',
    r2Key: `t/${tenantId}/${id}`,
    contentType: DOCX_MIME_TYPE,
    sizeBytes: 1,
    filename: 'form.docx',
    exif,
  })
  return id
}
async function incidentFile(exif?: Record<string, unknown>) {
  const attachmentId = await file(exif)
  await admin.db.insert(incidentAttachments).values({ tenantId, incidentId, attachmentId })
  return attachmentId
}
const load = async (id: string) =>
  (await admin.db.select().from(attachments).where(eq(attachments.id, id)))[0]
const attach = (attachmentId: string) =>
  attachEquipmentFile({ itemId, attachmentId, kind: 'other', label: null })
function remove(attachmentId: string) {
  const form = new FormData()
  form.set('itemId', itemId)
  form.set('attachmentId', attachmentId)
  return deleteEquipmentFile(form)
}

beforeAll(async () => {
  await admin.db.insert(tenants).values({ id: tenantId, slug: tenantId, name: 'Files' })
  await admin.db.insert(users).values({ id: userId, name: 'U', email: `${userId}@example.test` })
  await admin.db.insert(incidents).values({
    id: incidentId,
    tenantId,
    reference: 'INC-1',
    title: 'Fall',
    type: 'near_miss',
    severity: 'no_injury',
    occurredAt: new Date(),
  })
  await admin.db.insert(documents).values({ id: documentId, tenantId, key: 'D1', title: 'Doc' })
  await admin.db
    .insert(equipmentItems)
    .values({ id: itemId, tenantId, assetTag: 'E1', name: 'Lift', qrToken: randomUUID() })
})
beforeEach(() =>
  mocks.context.mockResolvedValue({
    tenantId,
    userId,
    membership: null,
    personId: null,
    isSuperAdmin: false,
    permissions: new Set([
      'documents.manage',
      'equipment.manage',
      'equipment.read.all',
      'equipment.read',
      'incidents.read.all',
      'safe-distance.read',
    ]),
    scopes: [],
    locale: 'en',
    db,
  }),
)
afterAll(async () => {
  await db(async (tx) => {
    await tx.delete(attachments)
    await tx.delete(storageObjectDeletionOutbox)
  })
  await admin.db.delete(tenants).where(eq(tenants.id, tenantId))
  await admin.db.delete(users).where(eq(users.id, userId))
  await app.sql.end()
  await admin.sql.end()
})

it('a document working file is never the file of another record', async () => {
  await expect(importDocumentMaster(documentId, await incidentFile())).rejects.toThrow(SHARED)

  const own = await file()
  await importDocumentMaster(documentId, own)
  // Importing the same file again is not a conflict with itself.
  await importDocumentMaster(documentId, own)
})

it('an equipment item only takes a file no other record uses', async () => {
  expect(await attach(await incidentFile())).toMatchObject({
    ok: false,
    error: expect.stringContaining(SHARED),
  })
  const own = await file()
  expect(await attach(own)).toEqual({ ok: true })
  expect(await attach(own)).toEqual({ ok: true })
  await remove(own)
  expect(await load(own)).toBeUndefined()
})

it('counts a record that keeps its files as a list of ids', async () => {
  const listed = await file()
  await admin.db
    .insert(safeDistanceRecords)
    .values({ tenantId, reference: 'SD-1', attachmentIds: [listed] })
  expect(await attach(listed)).toMatchObject({ ok: false, error: expect.stringContaining(SHARED) })
})

it('removing a file another record uses only takes it off the equipment item', async () => {
  const shared = await incidentFile({ equipmentId: itemId, kind: 'other', label: 'x', width: 4 })
  await remove(shared)
  expect((await load(shared))?.exif).toEqual({ width: 4 })
})
