import JSZip from 'jszip'
import { SaxesParser } from 'saxes'
import { chargeEntries, inflate, MAX_EXTRA_BYTES } from './docx-zip'

// ExcelJS inflates and builds a whole workbook before anyone can count its
// cells, and expands some ranges cell by cell. These limits are checked on the
// package itself, before ExcelJS sees it.
const MAX_ENTRIES = 2_000
const MAX_TOTAL_BYTES = 64 * 1024 * 1024
// 250,000 cells, each with its own string, take about a million.
const MAX_ELEMENTS = 1_500_000
// Validated areas, merged areas and defined names, summed. Room for two whole
// columns of validation, which is how Excel stores "the entire column".
const MAX_RANGE_CELLS = 2_500_000

// ExcelJS keeps a full cell for each merged or named one.
const CELL_WEIGHT = 10
const MAX_ROWS = 1_048_576
const MAX_COLUMNS = 16_384

const TOO_LARGE = 'Spreadsheet is too large once unpacked.'

/** Row and column the way ExcelJS reads them: it skips other characters. */
function decodeCell(ref: string): { row: number; col: number } {
  const [, letters, digits] = /^([A-Z]*)(\d*)/.exec(ref.replace(/[^A-Z\d]/g, ''))!
  let col = 0
  for (const letter of letters!) col = col * 26 + letter.charCodeAt(0) - 64
  return { row: Number(digits), col }
}

/** How many cells references such as `A1:B9` or `'My sheet'!$A$1:$B$9` cover. */
function rangeCells(refs: string[]): number {
  let cells = 0
  for (const ref of refs) {
    const [from, to] = ref.slice(ref.indexOf('!') + 1).split(':')
    if (!from || !to) continue
    const a = decodeCell(from)
    const b = decodeCell(to)
    // Not a cell (a formula or a structured reference); ExcelJS skips it too.
    if (Math.max(a.col, b.col) > MAX_COLUMNS) continue
    cells += (Math.abs(a.row - b.row) + 1) * (Math.abs(a.col - b.col) + 1)
  }
  return cells
}

/** Throw when loading this XLSX could exhaust the process, without loading it. */
export async function assertXlsxLoadable(bytes: Buffer): Promise<void> {
  try {
    chargeEntries(bytes, { entries: MAX_ENTRIES, extraBytes: MAX_EXTRA_BYTES })
  } catch (error) {
    throw new Error(TOO_LARGE, { cause: error })
  }
  const zip = await JSZip.loadAsync(bytes)
  let remainingBytes = MAX_TOTAL_BYTES
  let elements = 0
  let rangeTotal = 0
  const chargeRange = (cells: number) => {
    rangeTotal += cells
    if (rangeTotal > MAX_RANGE_CELLS) throw new Error('Spreadsheet has ranges that are too large.')
  }
  for (const entry of Object.values(zip.files)) {
    if (entry.dir) continue
    const data = await inflate(entry, remainingBytes).catch((error: unknown) => {
      throw new Error(TOO_LARGE, { cause: error })
    })
    remainingBytes -= data.length
    if (!/\.(?:xml|rels|vml)/i.test(entry.name)) continue

    const parser = new SaxesParser({ xmlns: false })
    // Reported again, or tolerated, by ExcelJS; this only counts.
    parser.on('error', () => {})
    let nameText: string | null = null
    parser.on('opentag', ({ name, attributes }) => {
      if (++elements > MAX_ELEMENTS) throw new Error(TOO_LARGE)
      const attribute = attributes as Record<string, string>
      switch (name) {
        case 'mergeCell':
          return chargeRange(CELL_WEIGHT * rangeCells([attribute.ref ?? '']))
        case 'dataValidation':
          return chargeRange(rangeCells((attribute.sqref ?? '').split(/\s+/)))
        case 'col':
          // ExcelJS builds an object for every column up to `max`.
          return chargeRange(Number.parseInt(attribute.max ?? '', 10) || 0)
        case 'row':
          if (Number.parseInt(attribute.r ?? '', 10) > MAX_ROWS) throw new Error(TOO_LARGE)
          return
        case 'definedName':
          nameText = ''
      }
    })
    parser.on('text', (text) => {
      if (nameText !== null) nameText += text
    })
    parser.on('closetag', ({ name }) => {
      if (name !== 'definedName' || nameText === null) return
      chargeRange(CELL_WEIGHT * rangeCells(nameText.replace(/'(?:[^']|'')*'/g, '').split(',')))
      nameText = null
    })
    parser.write(data.toString('utf8')).close()
  }
}
