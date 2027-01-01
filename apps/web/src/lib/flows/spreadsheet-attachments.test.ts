import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
const getObject = vi.hoisted(() => vi.fn())
vi.mock('@beaconhs/storage', () => ({ getObject }))

import ExcelJS from 'exceljs'
import type { RequestContext } from '@beaconhs/tenant'
import { renderSpreadsheetAttachments } from './spreadsheet-attachments'

type Zip = {
  file(name: string): { async(type: 'string'): Promise<string> } | null
  file(name: string, data: string): unknown
  generateAsync(options: object): Promise<Buffer>
}
// ExcelJS writes the package; its own JSZip reopens it to plant hostile parts.
const { default: JSZip } = (await import('jszip' as string)) as {
  default: { loadAsync(data: Buffer): Promise<Zip> }
}

const SHEET = 'xl/worksheets/sheet1.xml'

async function template(edit?: (zip: Zip) => Promise<unknown> | unknown): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook()
  const sheet = workbook.addWorksheet('My Sheet')
  sheet.getCell('A1').value = '{{title}}'
  sheet.getCell('A2').value = '{{SIGNATURE-NAME}}'
  sheet.mergeCells('C1:D2')
  sheet.getCell('B1').dataValidation = { type: 'list', formulae: ['"a,b"'] }
  workbook.definedNames.add("'My Sheet'!$A$1:$B$2", 'area')
  const zip = await JSZip.loadAsync(Buffer.from(await workbook.xlsx.writeBuffer()))
  await edit?.(zip)
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })
}

const replaceIn = (name: string, from: string | RegExp, to: string) => async (zip: Zip) => {
  const xml = await zip.file(name)!.async('string')
  const edited = xml.replace(from, to)
  expect(edited).not.toBe(xml)
  zip.file(name, edited)
}

async function render(bytes: Buffer, values: Record<string, unknown> = {}) {
  getObject.mockResolvedValue(bytes)
  const row = {
    id: 't',
    key: 'k',
    filename: 'form.xlsx',
    contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    sizeBytes: bytes.length,
  }
  const tx = { select: () => ({ from: () => ({ where: async () => [row] }) }) }
  const ctx = { db: (run: (t: unknown) => unknown) => run(tx) } as unknown as RequestContext
  const [attachment] = await renderSpreadsheetAttachments(
    ctx,
    [{ templateAttachmentId: 't' }],
    values,
  )
  const workbook = new ExcelJS.Workbook()
  const content = Buffer.from(attachment!.content as string, 'base64')
  await workbook.xlsx.load(content as unknown as Parameters<typeof workbook.xlsx.load>[0])
  return workbook.worksheets[0]!
}

describe('renderSpreadsheetAttachments', () => {
  let load: ReturnType<typeof vi.spyOn>
  beforeEach(() => {
    load?.mockRestore()
  })

  it('fills an ordinary template', async () => {
    const sheet = await render(await template(), {
      title: 'Toolbox talk',
      signatures: [{ name: 'Ann' }, { name: 'Bob' }],
    })
    expect([
      sheet.getCell('A1').value,
      sheet.getCell('A2').value,
      sheet.getCell('A3').value,
    ]).toEqual(['Toolbox talk', 'Ann', 'Bob'])
  })

  it('leaves no signature marker behind when nobody signed', async () => {
    const sheet = await render(await template(), { title: 'Toolbox talk' })
    expect(sheet.getCell('A2').value || '').toBe('')
  })

  it.each([
    [
      'inflates far past its size',
      (zip: Zip) => zip.file('xl/media/a.png', '0'.repeat(70_000_000)),
    ],
    [
      'holds millions of cells',
      replaceIn(SHEET, '<sheetData>', `<sheetData><row r="9">${'<c/>'.repeat(1_600_000)}</row>`),
    ],
    ['merges the whole sheet', replaceIn(SHEET, 'ref="C1:D2"', 'ref="C1:XFD1048576"')],
    [
      'merges a range written with other characters',
      replaceIn(SHEET, 'ref="C1:D2"', 'ref="C1-048576:XFD1048576!"'),
    ],
    [
      'validates a range written with other characters',
      replaceIn(SHEET, 'sqref="B1"', 'sqref="B1-048576:XFD1048576"'),
    ],
    ['validates the whole sheet', replaceIn(SHEET, 'sqref="B1"', 'sqref="B1 B2:XFD1048576"')],
    [
      'declares endless columns',
      replaceIn(SHEET, '<sheetData>', '<cols><col min="1" max="999999999"/></cols><sheetData>'),
    ],
    ['numbers a row past the last one', replaceIn(SHEET, 'r="2"', 'r="999999999"')],
  ])(
    'refuses, before ExcelJS loads it, a template that %s',
    async (_name, edit) => {
      const bytes = await template(edit)
      expect(bytes.length).toBeLessThan(1024 * 1024)
      const { xlsx } = new ExcelJS.Workbook()
      load = vi
        .spyOn(Object.getPrototypeOf(xlsx) as { load: () => Promise<void> }, 'load')
        .mockRejectedValue(new Error('ExcelJS loaded the template'))
      await expect(render(bytes)).rejects.toThrow(/^Spreadsheet /)
    },
    30_000,
  )

  it.each([
    ['plainly', "'My Sheet'!$A$1:$XFD$1048576"],
    ['with a quote ExcelJS reads differently', "x'!$A$1:$XFD$1048576,'!$A$1"],
    ['after a whole-row name', "'My Sheet'!$1:$3,'My Sheet'!$A$1:$XFD$1048576"],
    ['as whole rows over and over', Array.from({ length: 300 }, () => '$1:$1048576').join(',')],
    ['past the last row', `$A$1${'0'.repeat(20)}:$B$1${'0'.repeat(20)}`],
    ['in many parts', Array.from({ length: 30 }, () => '$A$1:$J$1000').join(',')],
  ])('refuses a defined name that covers too many cells %s', async (_name, text) => {
    const bytes = await template(
      replaceIn(
        'xl/workbook.xml',
        /(<definedName [^>]*>)[^<]*/,
        `$1${text.replaceAll('$', '$$$$')}`,
      ),
    )
    await expect(render(bytes)).rejects.toThrow('defined names that cover too many cells')
  })

  it('accepts names for whole rows and whole columns', async () => {
    const names = "'My Sheet'!$$1:$$3,'My Sheet'!$$A:$$C"
    const bytes = await template(
      replaceIn('xl/workbook.xml', /(<definedName [^>]*>)[^<]*/, `$1${names}`),
    )
    expect((await render(bytes, { title: 'Named' })).getCell('A1').value).toBe('Named')
  })

  it('accepts a large print area, which ExcelJS does not expand', async () => {
    const area = `<definedName name="_xlnm.Print_Area" localSheetId="0">'My Sheet'!$$A$$1:$$H$$60000</definedName>`
    const bytes = await template(
      replaceIn('xl/workbook.xml', '<definedNames>', `<definedNames>${area}`),
    )
    const sheet = await render(bytes, { title: 'Printed' })
    expect(sheet.getCell('A1').value).toBe('Printed')
    expect(sheet.pageSetup.printArea).toBe('A1:H60000')
  })

  it('refuses rows whose only cell is far to the right', async () => {
    const rows = Array.from(
      { length: 10_000 },
      (_, i) => `<row r="${i + 9}"><c r="XFD${i + 9}"><v>1</v></c></row>`,
    )
    const bytes = await template(replaceIn(SHEET, '</sheetData>', `${rows.join('')}</sheetData>`))
    // hasValues is what looks through every empty position of a row.
    const row = new ExcelJS.Workbook().addWorksheet('S').getRow(1)
    const visit = vi.spyOn(Object.getPrototypeOf(row) as { hasValues: boolean }, 'hasValues', 'get')
    await expect(render(bytes)).rejects.toThrow('too far to the right')
    expect(visit).not.toHaveBeenCalled()
    visit.mockRestore()
  }, 30_000)

  it('refuses to repeat a wide signature row for many signatures', async () => {
    const bytes = await template(
      replaceIn(SHEET, '</sheetData>', '<row r="9"><c r="XFD9"><v>1</v></c></row></sheetData>'),
    )
    const signatures = (count: number) => ({
      signatures: Array.from({ length: count }, () => ({ name: 'Ann' })),
    })
    await expect(render(bytes, signatures(2))).resolves.toBeDefined()
    await expect(render(bytes, signatures(16))).rejects.toThrow('at most 250000 cells')
  })

  it('counts every cell a signature marker fills', async () => {
    const workbook = new ExcelJS.Workbook()
    workbook.addWorksheet('S').addRow(Array.from({ length: 500 }, () => '{{SIGNATURE-COVID}}'))
    const bytes = Buffer.from(await workbook.xlsx.writeBuffer())
    const signatures = Array.from({ length: 501 }, () => ({ name: 'Ann' }))
    await expect(render(bytes, { signatures })).rejects.toThrow('at most 250000 cells')
  })
})
