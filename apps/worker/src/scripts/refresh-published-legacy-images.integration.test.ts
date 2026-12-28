import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import type { Database } from '@beaconhs/db'

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0]
const state = vi.hoisted(() => ({
  pools: [] as Array<{ end: () => Promise<void> }>,
  written: [] as string[],
}))
vi.mock('@beaconhs/db', async (load) => {
  const actual = await load<typeof import('@beaconhs/db')>()
  for (const value of [process.env.DATABASE_URL, process.env.SUPERADMIN_DATABASE_URL])
    if (!value || !['localhost', '127.0.0.1', '::1', '[::1]'].includes(new URL(value).hostname))
      throw new Error('This test requires an isolated localhost database')
  const app = actual.createClient({ url: process.env.DATABASE_URL!, max: 2 })
  const admin = actual.createClient({ url: process.env.SUPERADMIN_DATABASE_URL!, max: 2 })
  state.pools.push(app.sql, admin.sql)
  return {
    ...actual,
    db: app.db,
    withSuperAdmin: async <T>(_db: Database, run: (tx: Transaction) => Promise<T>) =>
      admin.db.transaction((tx) => run(tx)),
  }
})
vi.mock('@beaconhs/storage', async (load) => ({
  ...(await load<typeof import('@beaconhs/storage')>()),
  getObject: async ({ key }: { key: string }) => Buffer.from(key),
  putObject: async ({ key }: { key: string }) => void state.written.push(key),
}))
vi.mock('@beaconhs/office/docx-text', () => ({ docxWording: async () => 'the same words' }))
vi.mock('../workers/document-render', () => ({ renderDocumentVersion: async () => undefined }))

import { eq } from 'drizzle-orm'
import { db, withSuperAdmin, withTenant } from '@beaconhs/db'
import {
  attachments,
  auditLog,
  documents,
  documentVersions,
  storageObjectDeletionOutbox,
  tenants,
} from '@beaconhs/db/schema'
import { newAttachmentKey } from '@beaconhs/storage'

const tenantId = randomUUID()
const repairedAt = new Date('2026-11-01T00:00:00Z')
const published = { untouched: '', edited: '' }

beforeAll(async () => {
  await withSuperAdmin(db, (tx) =>
    tx.insert(tenants).values({ id: tenantId, slug: tenantId, name: 'Legacy images' }),
  )
  await withTenant(db, tenantId, async (tx) => {
    for (const key of ['untouched', 'edited'] as const) {
      const file = async (updatedAt: Date) => {
        const r2Key = newAttachmentKey({ tenantId, kind: 'document', filename: 'a.docx' })
        const [row] = await tx
          .insert(attachments)
          .values({
            tenantId,
            kind: 'document',
            r2Key,
            contentType: 'application/octet-stream',
            sizeBytes: 1,
            filename: 'a.docx',
            updatedAt,
          })
          .returning({ id: attachments.id })
        return { id: row!.id, r2Key }
      }
      const master = await file(
        key === 'edited' ? new Date(repairedAt.getTime() + 86_400_000) : repairedAt,
      )
      const snapshot = await file(repairedAt)
      published[key] = snapshot.r2Key
      const [doc] = await tx
        .insert(documents)
        .values({ tenantId, key, title: key, sourceAttachmentId: master.id })
        .returning({ id: documents.id })
      await tx.insert(documentVersions).values({
        tenantId,
        documentId: doc!.id,
        version: 1,
        docxAttachmentId: snapshot.id,
        publishedAt: repairedAt,
      })
      await tx.insert(auditLog).values({
        tenantId,
        entityType: 'document',
        entityId: doc!.id,
        action: 'update',
        summary: 'Embedded 2 legacy linked image(s) into A (working master)',
        occurredAt: repairedAt,
      })
    }
  })
})
afterAll(async () => {
  await withTenant(db, tenantId, async (tx) => {
    await tx.delete(documentVersions).where(eq(documentVersions.tenantId, tenantId))
    await tx.delete(documents).where(eq(documents.tenantId, tenantId))
    await tx.delete(attachments).where(eq(attachments.tenantId, tenantId))
  })
  await withSuperAdmin(db, async (tx) => {
    await tx
      .delete(storageObjectDeletionOutbox)
      .where(eq(storageObjectDeletionOutbox.tenantId, tenantId))
    await tx.delete(tenants).where(eq(tenants.id, tenantId))
  })
  await Promise.all(state.pools.map((pool) => pool.end()))
})

it('leaves a document alone when its master was edited after the images were restored', async () => {
  const exited = new Promise((resolve) =>
    vi.spyOn(process, 'exit').mockImplementation((code) => resolve(code) as never),
  )
  const argv = process.argv
  process.argv = [...argv, '--apply']
  try {
    await import('./refresh-published-legacy-images')
    expect(await exited).toBe(0)
  } finally {
    process.argv = argv
    vi.restoreAllMocks()
  }
  expect(state.written).toContain(published.untouched)
  expect(state.written).not.toContain(published.edited)
})
