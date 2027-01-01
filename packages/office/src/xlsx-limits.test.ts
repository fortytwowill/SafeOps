import { describe, expect, it } from 'vitest'
import JSZip from 'jszip'
import { assertXlsxLoadable } from './xlsx-limits'

describe('XLSX load limits', () => {
  it('does not let a negative column maximum cancel a large range', async () => {
    const zip = new JSZip()
    zip.file(
      'xl/worksheets/sheet1.xml',
      '<worksheet><cols><col min="1" max="-999999999"/></cols><dataValidations><dataValidation sqref="A1:B1250001"/></dataValidations></worksheet>',
    )
    const bytes = await zip.generateAsync({ type: 'nodebuffer' })
    await expect(assertXlsxLoadable(bytes)).rejects.toThrow(
      'Spreadsheet has ranges that are too large.',
    )
  })
})
