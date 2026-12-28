import { getObject, headObject } from '@beaconhs/storage'

const MAX_DOCUMENT_BOOK_SOURCE_BYTES = 50 * 1024 * 1024
const MAX_DOCUMENT_BOOK_TOTAL_SOURCE_BYTES = 250 * 1024 * 1024

/** Fetch the published PDF of every document in a book, in order. */
export async function loadBookSources<
  Entry extends { key: string; pdfKey: string; sizeBytes: number },
>(entries: Entry[]): Promise<{ entry: Entry; bytes: Buffer }[]> {
  // Everything is held in memory at once, so check the whole book before the first download.
  // Each download must then match its recorded size.
  const total = entries.reduce((sum, entry) => sum + entry.sizeBytes, 0)
  if (total > MAX_DOCUMENT_BOOK_TOTAL_SOURCE_BYTES) {
    throw new Error('Document book exceeds the total source size limit.')
  }
  return Promise.all(
    entries.map(async (entry) => {
      const metadata = await headObject({ key: entry.pdfKey })
      if (!metadata) throw new Error(`Published PDF object is missing for document ${entry.key}.`)
      if (
        metadata.contentLength <= 0 ||
        metadata.contentLength !== entry.sizeBytes ||
        metadata.contentLength > MAX_DOCUMENT_BOOK_SOURCE_BYTES
      ) {
        throw new Error(
          `Published PDF for document ${entry.key} exceeds the document-book size limit.`,
        )
      }
      const bytes = await getObject({ key: entry.pdfKey })
      if (
        bytes.length !== metadata.contentLength ||
        !bytes.subarray(0, 5).equals(Buffer.from('%PDF-'))
      ) {
        throw new Error(
          `Published PDF for document ${entry.key} is missing, truncated, or invalid.`,
        )
      }
      return { entry, bytes }
    }),
  )
}
