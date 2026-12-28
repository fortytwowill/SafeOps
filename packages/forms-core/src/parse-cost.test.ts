import { describe, expect, it } from 'vitest'
import { isRichTextTooCostly, sanitizeDocumentHtml } from './sanitize'
import { htmlToText } from './text'

const hostile = {
  'unclosed formatting': '<b>x'.repeat(5_000),
  'deep nesting': '<div>'.repeat(5_000),
  'many attributes on one tag': `<p ${Array.from({ length: 20_000 }, (_, i) => `a${i}`).join(' ')}>x</p>`,
  'open formatting re-created in every block': `${'<b><i><u><s><tt><em><big><code><font><small>'.repeat(3)}${'<p>x</p>'.repeat(20_000)}`,
}

describe('rich text parse cost', () => {
  it.each(Object.entries(hostile))('does not parse %s', (_name, html) => {
    expect(isRichTextTooCostly(html)).toBe(true)
    // Nothing is parsed into elements, and nothing the author wrote is lost.
    const clean = sanitizeDocumentHtml(html)
    expect(clean.startsWith('&lt;')).toBe(true)
    expect(clean).not.toContain('<')
    expect(sanitizeDocumentHtml(clean)).toBe(clean)
    expect(htmlToText(html).startsWith('<')).toBe(true)
  })

  it('keeps large well-formed documents', () => {
    const row = `<tr>${'<td colspan="1" style="text-align: left;"><p>x</p></td>'.repeat(10)}</tr>`
    const html = `<table><tbody>${row.repeat(500)}</tbody></table>`
    expect(sanitizeDocumentHtml(html)).toContain('<td colspan="1"')
  })

  it('keeps old documents with unclosed paragraphs and embedded svg', () => {
    expect(htmlToText('<p>one'.repeat(200)).split('\n')).toHaveLength(200)
    expect(sanitizeDocumentHtml('<p>a</p><svg><g></g></svg>')).toBe('<p>a</p>')
  })
})
