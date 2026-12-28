import { describe, expect, it } from 'vitest'
import { isRichTextTooCostly, sanitizeDocumentHtml } from './sanitize'
import { htmlToText } from './text'

const hostile = {
  'unclosed formatting': '<b>x'.repeat(5_000),
  'closing tags that only look right': '<strike>x</stri\u212ae>'.repeat(5_000),
  'thousands of options': `<select>${'<option>x</option>'.repeat(8_000)}</select>`,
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

  it('keeps long documents with unclosed paragraphs and inline svg', () => {
    expect(htmlToText('<p>one'.repeat(600)).split('\n')).toHaveLength(600)
    const text = '<p>a</p>'.repeat(600)
    expect(sanitizeDocumentHtml(`${text}<svg><g></g></svg>`)).toBe(text)
  })
})
