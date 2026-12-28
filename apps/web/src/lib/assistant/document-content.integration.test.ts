import { randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { createClient, withTenant } from '@beaconhs/db'
import {
  attachments,
  documentVersions,
  documents,
  storageObjectDeletionOutbox,
  tenants,
} from '@beaconhs/db/schema'
import type { RequestContext } from '@beaconhs/tenant'

const storage = vi.hoisted(() => ({ getObject: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('@beaconhs/storage', () => storage)
import { getDocumentPdfBytes, getDocumentText } from './document-content'

for (const url of [process.env.DATABASE_URL, process.env.SUPERADMIN_DATABASE_URL]) {
  if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname))
    throw new Error('Assistant document tests require an isolated localhost database')
}
const app = createClient({ url: process.env.DATABASE_URL })
const admin = createClient({ url: process.env.SUPERADMIN_DATABASE_URL })
const tenantId = randomUUID()
let openTransactions = 0
const ctx = {
  tenantId,
  isSuperAdmin: false,
  permissions: new Set(['documents.manage']),
  db: async (run: Parameters<RequestContext['db']>[0]) => {
    openTransactions += 1
    try {
      return await withTenant(app.db, tenantId, run)
    } finally {
      openTransactions -= 1
    }
  },
} as unknown as RequestContext

/** A minimal PDF whose pages each show one line of text. */
function pdf(pageTexts: string[]): Buffer {
  const objects = [
    '<</Type/Catalog/Pages 2 0 R>>',
    '',
    '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>',
  ]
  const kids: string[] = []
  for (const text of pageTexts) {
    const stream = `BT /F1 12 Tf 20 100 Td (${text}) Tj ET`
    objects.push(`<</Length ${stream.length}>>stream\n${stream}\nendstream`)
    objects.push(
      `<</Type/Page/Parent 2 0 R/MediaBox[0 0 600 200]/Contents ${objects.length} 0 R/Resources<</Font<</F1 3 0 R>>>>>>`,
    )
    kids.push(`${objects.length} 0 R`)
  }
  objects[1] = `<</Type/Pages/Count ${kids.length}/Kids[${kids.join(' ')}]>>`
  let out = '%PDF-1.4\n'
  const offsets = objects.map((body, i) => {
    const at = out.length
    out += `${i + 1} 0 obj${body}endobj\n`
    return at
  })
  const xref = out.length
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  out += offsets.map((at) => `${String(at).padStart(10, '0')} 00000 n \n`).join('')
  out += `trailer<</Size ${objects.length + 1}/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF`
  return Buffer.from(out, 'latin1')
}

async function addPdf(sizeBytes: number) {
  const [documentId, attachmentId] = [randomUUID(), randomUUID()]
  await ctx.db(async (tx) => {
    await tx.insert(attachments).values({
      id: attachmentId,
      tenantId,
      kind: 'document',
      r2Key: `t/${tenantId}/${attachmentId}`,
      contentType: 'application/pdf',
      sizeBytes,
      filename: 'a.pdf',
    })
    await tx
      .insert(documents)
      .values({ id: documentId, tenantId, key: documentId, title: 'Manual' })
    await tx
      .insert(documentVersions)
      .values({ tenantId, documentId, version: 1, contentAttachmentId: attachmentId })
  })
  return documentId
}

beforeAll(async () => {
  await admin.db.insert(tenants).values({ id: tenantId, slug: tenantId, name: 'Assistant PDFs' })
})
beforeEach(() => storage.getObject.mockReset())
afterAll(async () => {
  await ctx.db(async (tx) => {
    await tx.delete(documentVersions)
    await tx.delete(attachments)
    await tx.delete(storageObjectDeletionOutbox)
  })
  await admin.db.delete(tenants).where(eq(tenants.id, tenantId))
  await Promise.all([app.sql.end(), admin.sql.end()])
})

it('refuses an oversized PDF without downloading it', async () => {
  const id = await addPdf(51 * 1024 * 1024)
  expect(await getDocumentText(ctx, id)).toEqual({ ok: false, error: 'file_too_large' })
  expect(await getDocumentPdfBytes(ctx, id)).toEqual({ ok: false, error: 'file_too_large' })
  expect(storage.getObject).not.toHaveBeenCalled()
})

it('downloads once for simultaneous readers, with no transaction open', async () => {
  const id = await addPdf(1_000)
  let transactionsDuringDownload = -1
  storage.getObject.mockImplementation(async () => {
    await new Promise((resolve) => setTimeout(resolve, 100))
    transactionsDuringDownload = openTransactions
    return pdf(['Always wear a harness above two metres', 'Report every near miss today'])
  })
  const results = await Promise.all([1, 2, 3].map(() => getDocumentText(ctx, id)))
  expect(storage.getObject).toHaveBeenCalledTimes(1)
  expect(transactionsDuringDownload).toBe(0)
  for (const result of results) {
    expect(result).toMatchObject({
      ok: true,
      doc: {
        source: 'pdf',
        pages: 2,
        scanned: false,
        truncated: false,
        text: '[Page 1]\nAlways wear a harness above two metres\n\n[Page 2]\nReport every near miss today',
      },
    })
  }
})

it('reads a PDF again after storage failed, but not after its content failed', async () => {
  const id = await addPdf(1_000)
  storage.getObject.mockRejectedValueOnce(new Error('storage is down'))
  expect(await getDocumentText(ctx, id)).toMatchObject({ ok: true, doc: { source: 'empty' } })
  storage.getObject.mockResolvedValueOnce(pdf(['Always wear a harness above two metres']))
  expect(await getDocumentText(ctx, id)).toMatchObject({ ok: true, doc: { source: 'pdf' } })

  const broken = await addPdf(1_000)
  storage.getObject.mockReset().mockResolvedValue(Buffer.from('not a PDF'))
  for (let read = 0; read < 2; read += 1)
    expect(await getDocumentText(ctx, broken)).toMatchObject({ doc: { source: 'empty' } })
  expect(storage.getObject).toHaveBeenCalledTimes(1)
})

it('stops at the page limit and says the text is incomplete', async () => {
  const id = await addPdf(1_000)
  storage.getObject.mockResolvedValue(
    pdf(Array(1_001).fill('Lock out the machine before cleaning')),
  )
  const result = await getDocumentText(ctx, id)
  expect(result).toMatchObject({ ok: true, doc: { pages: 1_001, truncated: true } })
  if (!result.ok) return
  expect(result.doc.text).toContain('[Page 1000]')
  expect(result.doc.text).not.toContain('[Page 1001]')
})
