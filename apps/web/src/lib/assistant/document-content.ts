// Full-text extraction for the assistant's document tools. Returns the COMPLETE
// readable text of a controlled document — in-app HTML docs are flattened to
// text, uploaded PDFs (documentVersions.contentAttachmentId) are run through
// `unpdf` (serverless pdf.js). This is what lets the agent read a hundreds-of-
// page PDF: read_document pages through this text and search_document greps it,
// the same way Claude Code navigates a large file (windowed read + search).
//
// Extracted PDF text is cached in-memory keyed by document+version so a long PDF
// is only parsed once per process. Permission is enforced exactly like the read tools
// (documents.read/manage + published-only for non-managers via documentReadFilter).

import { and, desc, eq, isNull, type SQL } from 'drizzle-orm'
import { attachments, documentVersions, documents } from '@beaconhs/db/schema'
import { can, type RequestContext } from '@beaconhs/tenant'
import { getObject } from '@beaconhs/storage'
import { documentVersionVisibilityWhere } from '@/lib/document-version-policy'
import { documentReadFilter } from './doc-access'

type DocumentTextSource = 'html' | 'pdf' | 'empty'

type DocumentText = {
  id: string
  key: string
  title: string
  status: string
  /** Full plain text of the document (may be very long). */
  text: string
  source: DocumentTextSource
  /** Page count for PDFs, else null. */
  pages: number | null
  /** True when a PDF yielded almost no text — likely a scanned/image-only PDF
   *  that needs visual reading rather than text extraction. */
  scanned: boolean
  /** True when reading stopped at a limit, so `text` is only the first part. */
  truncated: boolean
}

/** Returned when the document isn't found or the user may not read it. */
type DocumentTextResult =
  | { ok: true; doc: DocumentText }
  | { ok: false; error: 'not_found' | 'forbidden' | 'file_too_large' }

// ---- limits ----------------------------------------------------------------

/** pdf.js holds the whole file, and uploads may be far larger than this. */
const MAX_PDF_BYTES = 50 * 1024 * 1024
const MAX_PDF_PAGES = 1_000
const MAX_TEXT_CHARS = 2_000_000

// ---- extraction cache ------------------------------------------------------

type CacheEntry = Pick<DocumentText, 'source' | 'text' | 'pages' | 'scanned' | 'truncated'>
/** Holds promises, so readers arriving during an extraction share it. */
const CACHE = new Map<string, Promise<CacheEntry>>()
const CACHE_MAX = 16

function cachedPdfText(cacheKey: string, r2Key: string): Promise<CacheEntry> {
  const cached = CACHE.get(cacheKey)
  if (cached) return cached
  // Evict the oldest insertion when full.
  if (CACHE.size >= CACHE_MAX) {
    const oldest = CACHE.keys().next().value
    if (oldest !== undefined) CACHE.delete(oldest)
  }
  const entry = getObject({ key: r2Key })
    .catch((e) => {
      // Storage may answer next time. A PDF that cannot be read stays cached as empty.
      CACHE.delete(cacheKey)
      throw e
    })
    .then(extractPdfText)
    .catch((e): CacheEntry => {
      console.warn(`[assistant] PDF extraction failed for ${cacheKey}`, e)
      return EMPTY
    })
  CACHE.set(cacheKey, entry)
  return entry
}

const EMPTY: CacheEntry = {
  source: 'empty',
  text: '',
  pages: null,
  scanned: false,
  truncated: false,
}

/** Extract text from a PDF buffer with unpdf. Pages are separated by a marker so
 *  read_document/search_document can report which page a hit came from. */
async function extractPdfText(buffer: Buffer): Promise<CacheEntry> {
  // Lazy import keeps unpdf (and its bundled pdf.js) out of any non-PDF path.
  const { getDocumentProxy } = await import('unpdf')
  const pdf = await getDocumentProxy(new Uint8Array(buffer))
  try {
    const pages = pdf.numPages
    let text = ''
    let read = 0
    // One page at a time, so the limits hold before the rest is parsed.
    while (read < Math.min(pages, MAX_PDF_PAGES) && text.length < MAX_TEXT_CHARS) {
      read += 1
      const page = await pdf.getPage(read)
      const { items } = await page.getTextContent()
      const pageText = items
        .map((item) => ('str' in item ? item.str + (item.hasEOL ? '\n' : '') : ''))
        .join('')
      text += `\n[Page ${read}]\n${pageText.replace(/[ \t]+/g, ' ').trim()}\n`
      page.cleanup()
    }
    const truncated = read < pages || text.length > MAX_TEXT_CHARS
    text = text.slice(0, MAX_TEXT_CHARS).trim()
    // Heuristic: a real text PDF has plenty of characters per page. A scanned PDF
    // (image-only, no text layer) yields almost nothing.
    const stripped = text.replace(/\[Page \d+\]/g, '').replace(/\s+/g, '')
    const scanned = read > 0 && stripped.length / read < 24
    return { source: 'pdf', text, pages, scanned, truncated }
  } finally {
    await pdf.loadingTask.destroy()
  }
}

// ---- main entry ------------------------------------------------------------

/**
 * Load a document's full readable text, permission-gated and cached. The text
 * may be very long (a 200-page PDF) — callers window or search it rather than
 * sending the whole thing to the model.
 */
export async function getDocumentText(
  ctx: RequestContext,
  id: string,
): Promise<DocumentTextResult> {
  if (!can(ctx, 'documents.read') && !can(ctx, 'documents.manage')) {
    return { ok: false, error: 'forbidden' }
  }
  const includeUnpublished = ctx.isSuperAdmin || can(ctx, 'documents.manage')
  const found = await ctx.db(async (tx) => {
    const conds: SQL[] = [eq(documents.id, id), isNull(documents.deletedAt)]
    const filter = documentReadFilter(ctx)
    if (filter) conds.push(filter)
    const [doc] = await tx
      .select({
        id: documents.id,
        key: documents.key,
        title: documents.title,
        status: documents.status,
      })
      .from(documents)
      .where(and(...conds))
      .limit(1)
    if (!doc) return null

    // The latest visible version drives the cache key + content source.
    // Managers may inspect an uploaded replacement before publishing; readers
    // remain on the last explicitly published version.
    const [version] = await tx
      .select({
        id: documentVersions.id,
        version: documentVersions.version,
        text: documentVersions.textContent,
        attachmentId: documentVersions.contentAttachmentId,
      })
      .from(documentVersions)
      .where(documentVersionVisibilityWhere(id, includeUnpublished))
      .orderBy(desc(documentVersions.version))
      .limit(1)

    const [att] = version?.attachmentId
      ? await tx
          .select({
            r2Key: attachments.r2Key,
            contentType: attachments.contentType,
            sizeBytes: attachments.sizeBytes,
          })
          .from(attachments)
          .where(eq(attachments.id, version.attachmentId))
          .limit(1)
      : []
    return { doc, version, att }
  })
  if (!found) return { ok: false, error: 'not_found' }
  const { doc, version, att } = found

  // From here on nothing holds a database connection: download and parsing are slow.
  let entry = EMPTY
  if (version?.attachmentId) {
    // A non-PDF attachment (e.g. an image) has no text layer to read.
    if (att?.contentType === 'application/pdf') {
      if (att.sizeBytes > MAX_PDF_BYTES) return { ok: false, error: 'file_too_large' }
      entry = await cachedPdfText(`${id}:${version.id}`, att.r2Key)
    }
  } else {
    // Authored document → the text the worker extracted from the published
    // DOCX snapshot (unpublished drafts live in the Word master and aren't
    // readable here).
    const text = (version?.text ?? '').trim()
    if (text) entry = { ...EMPTY, source: 'html', text }
  }
  return { ok: true, doc: { ...doc, ...entry } }
}

// ---- raw PDF bytes (for vision rasterization) ------------------------------

type DocumentPdfBytesResult =
  | { ok: true; bytes: Buffer; title: string }
  | { ok: false; error: 'not_found' | 'forbidden' | 'not_pdf' | 'file_too_large' }

/**
 * Load the raw PDF bytes of a document's latest version, permission-gated exactly
 * like getDocumentText. The vision tool uses this to rasterize pages for an
 * image-only (scanned) PDF. Returns `not_pdf` when the latest version isn't an
 * uploaded PDF (in-app HTML docs have no file to render).
 */
export async function getDocumentPdfBytes(
  ctx: RequestContext,
  id: string,
): Promise<DocumentPdfBytesResult> {
  if (!can(ctx, 'documents.read') && !can(ctx, 'documents.manage')) {
    return { ok: false, error: 'forbidden' }
  }
  const includeUnpublished = ctx.isSuperAdmin || can(ctx, 'documents.manage')
  const found = await ctx.db(async (tx) => {
    const conds: SQL[] = [eq(documents.id, id), isNull(documents.deletedAt)]
    const filter = documentReadFilter(ctx)
    if (filter) conds.push(filter)
    const [doc] = await tx
      .select({ title: documents.title })
      .from(documents)
      .where(and(...conds))
      .limit(1)
    if (!doc) return null

    const [version] = await tx
      .select({ attachmentId: documentVersions.contentAttachmentId })
      .from(documentVersions)
      .where(documentVersionVisibilityWhere(id, includeUnpublished))
      .orderBy(desc(documentVersions.version))
      .limit(1)
    if (!version?.attachmentId) return { title: doc.title }

    const [att] = await tx
      .select({
        r2Key: attachments.r2Key,
        contentType: attachments.contentType,
        sizeBytes: attachments.sizeBytes,
      })
      .from(attachments)
      .where(eq(attachments.id, version.attachmentId))
      .limit(1)
    return { title: doc.title, att }
  })
  if (!found) return { ok: false, error: 'not_found' }
  const { title, att } = found
  if (att?.contentType !== 'application/pdf') return { ok: false, error: 'not_pdf' }
  if (att.sizeBytes > MAX_PDF_BYTES) return { ok: false, error: 'file_too_large' }

  try {
    return { ok: true, bytes: await getObject({ key: att.r2Key }), title }
  } catch (e) {
    console.warn(`[assistant] PDF bytes load failed for ${id}`, e)
    return { ok: false, error: 'not_found' }
  }
}
