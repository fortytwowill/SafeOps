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
// Validated and merged areas, summed. Room for two whole columns of validation,
// which is how Excel stores "the entire column".
const MAX_RANGE_CELLS = 2_500_000
// ExcelJS keeps a full cell for each merged one.
const MERGED_CELL_WEIGHT = 10
const MAX_ROWS = 1_048_576

const TOO_LARGE = 'Spreadsheet is too large once unpacked.'

const RANGE = /^\$?([A-Z]{1,3})\$?(\d{1,7}):\$?([A-Z]{1,3})\$?(\d{1,7})$/
// ExcelJS expands neither one cell nor whole columns or rows written like this.
const NOT_EXPANDED = /^(?:[^:]*|\$?[A-Z]{1,3}:\$?[A-Z]{1,3}|\$?\d{1,7}:\$?\d{1,7})$/

function columnNumber(letters: string): number {
  let column = 0
  for (const letter of letters) column = column * 26 + letter.charCodeAt(0) - 64
  return column
}

/**
 * How many cells a reference such as `A1:B9` covers. ExcelJS also reads ranges
 * with other characters in them, so those are refused instead of guessed at.
 */
function rangeCells(ref: string): number {
  if (NOT_EXPANDED.test(ref)) return 0
  const range = RANGE.exec(ref)
  if (!range) throw new Error('Spreadsheet has a cell range that cannot be read.')
  const [, left, top, right, bottom] = range
  return (
    (Math.abs(Number(top) - Number(bottom)) + 1) *
    (Math.abs(columnNumber(left!) - columnNumber(right!)) + 1)
  )
}

/**
 * Throw when loading this XLSX could exhaust the process, without loading it.
 * Defined names are not covered: only ExcelJS knows which it would expand.
 */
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
    parser.on('opentag', ({ name, attributes }) => {
      if (++elements > MAX_ELEMENTS) throw new Error(TOO_LARGE)
      const attribute = attributes as Record<string, string>
      switch (name) {
        case 'mergeCell':
          return chargeRange(MERGED_CELL_WEIGHT * rangeCells(attribute.ref ?? ''))
        case 'dataValidation':
          for (const ref of (attribute.sqref ?? '').split(/\s+/)) chargeRange(rangeCells(ref))
          return
        case 'col': {
          // ExcelJS builds an object for every column up to `max`.
          const max = Number.parseInt(attribute.max ?? '', 10)
          return chargeRange(Number.isFinite(max) ? Math.max(0, max) : 0)
        }
        case 'row':
          if (Number.parseInt(attribute.r ?? '', 10) > MAX_ROWS) throw new Error(TOO_LARGE)
      }
    })
    parser.write(data.toString('utf8')).close()
  }
}
