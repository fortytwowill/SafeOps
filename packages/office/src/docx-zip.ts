import JSZip from 'jszip'

// A DOCX is an attacker-supplied ZIP, and a few kilobytes can inflate to
// gigabytes. Every part is read through here so inflation stops at a limit
// instead of exhausting the process. A 1,000-page manual has a few tens of MB
// of XML, and Word writes a few dozen to a few hundred entries.
export const MAX_DOCX_ENTRIES = 10_000
export const MAX_DOCX_PART_BYTES = 64 * 1024 * 1024
export const MAX_DOCX_READ_BYTES = 128 * 1024 * 1024

// The central directory's declared size can lie, so count what comes out.
function inflate(entry: JSZip.JSZipObject, limit: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    const stream = entry.nodeStream()
    stream
      .on('data', (chunk: Buffer) => {
        size += chunk.length
        if (size <= limit) {
          chunks.push(chunk)
          return
        }
        stream.pause()
        reject(new Error(`Word document is too large once unpacked: ${entry.name}`))
      })
      .on('error', reject)
      .on('end', () => resolve(Buffer.concat(chunks)))
      .resume()
  })
}

/** Open a DOCX; `read` returns a part's text, or null when the part is absent. */
export async function openDocx(bytes: Buffer) {
  const zip = await JSZip.loadAsync(bytes)
  if (Object.keys(zip.files).length > MAX_DOCX_ENTRIES) {
    throw new Error('Word document has too many parts')
  }
  let budget = MAX_DOCX_READ_BYTES
  const read = async (path: string): Promise<string | null> => {
    const entry = zip.file(path)
    if (!entry) return null
    const data = await inflate(entry, Math.min(MAX_DOCX_PART_BYTES, budget))
    budget -= data.length
    return data.toString('utf8')
  }
  return { zip, read }
}
