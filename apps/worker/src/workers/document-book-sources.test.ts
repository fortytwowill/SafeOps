import { beforeEach, expect, it, vi } from 'vitest'

const MiB = 1024 * 1024
const storage = vi.hoisted(() => ({ size: 0, getObject: vi.fn() }))
vi.mock('@beaconhs/storage', () => ({
  headObject: async () => ({ contentLength: storage.size }),
  getObject: storage.getObject,
}))

import { loadBookSources } from './document-book-sources'

const pdf = Buffer.from('%PDF-1.7')
const book = (count: number, sizeBytes: number) =>
  Array.from({ length: count }, (_, i) => ({ key: `doc-${i}`, pdfKey: `pdf-${i}`, sizeBytes }))

beforeEach(() => {
  storage.getObject.mockReset().mockResolvedValue(pdf)
})

it('refuses a book over the total size limit before it downloads anything', async () => {
  storage.size = 49 * MiB
  await expect(loadBookSources(book(6, storage.size))).rejects.toThrow('total source size limit')
  expect(storage.getObject).not.toHaveBeenCalled()
})

it('loads the documents in order and refuses one that is not its recorded size', async () => {
  storage.size = pdf.length
  const loaded = await loadBookSources(book(3, pdf.length))
  expect(loaded.map((source) => source.entry.key)).toEqual(['doc-0', 'doc-1', 'doc-2'])
  storage.getObject.mockResolvedValue(Buffer.concat([pdf, pdf]))
  await expect(loadBookSources(book(1, pdf.length))).rejects.toThrow('truncated, or invalid')
})
