import { describe, expect, it } from 'vitest'
import { sanitizeEmailFragment, sanitizeEmailHtml } from './index'
import { isMarkupTooCostly } from './markup-cost'
import { parseMarkup } from './parse-markup'

const attributes = (count: number) => Array.from({ length: count }, (_, i) => `a${i}`).join(' ')

describe('markup that is slow to sanitize', () => {
  it.each([
    ['unclosed formatting', '<b>x'.repeat(5_000)],
    ['deep nesting', '<div>'.repeat(5_000)],
    ['deep nesting inside templates', '<template>'.repeat(5_000)],
    ['deep nesting inside svg', `<svg>${'<g>'.repeat(5_000)}`],
    [
      'formatting copied into every block',
      `<p>${Array.from({ length: 60 }, (_, i) => `<b k=${i}>`).join('')}</p>${'<p>x</p>'.repeat(3_000)}`,
    ],
    ['many attributes on one tag', `<p ${attributes(20_000)}>x</p>`],
    ['many attributes on an unfinished tag', `<p ${attributes(20_000)}`],
    [
      'attributes gathered on one body',
      Array.from({ length: 60 }, (_, i) => `<body x${i}>`).join(''),
    ],
    // JavaScript lower-cases the Kelvin sign to k; the HTML parser does not.
    ['closing tags that only look right', '<strike>x</stri\u212ae>'.repeat(5_000)],
    // The parser ends the title first, so the comment it opens hides nothing.
    ['tags hidden behind raw text', `<title><!--</title>${'<b>x'.repeat(5_000)}`],
    ['thousands of options', `<select>${'<option>x</option>'.repeat(8_000)}</select>`],
    ['thousands of datalist options', `<datalist>${'<option>x</option>'.repeat(8_000)}</datalist>`],
    ['thousands of radio buttons', '<input type=radio name=a>'.repeat(8_000)],
    ['thousands of slots', '<slot>x</slot>'.repeat(8_000)],
    ['a large document inside one slot', `<slot>${'<p>x</p>'.repeat(8_000)}`],
    ['an unwrapped element with thousands of children', `<form>${'<img>'.repeat(8_000)}</form>`],
    ['a large document inside many elements', `${'<div>'.repeat(95)}${'<p>x</p>'.repeat(48_000)}`],
  ])('refuses %s', (_name, html) => {
    expect(isMarkupTooCostly(html)).toBe(true)
    expect(() => sanitizeEmailHtml(html)).toThrow('too complex')
    expect(() => sanitizeEmailFragment(html)).toThrow('too complex')
  })

  it('stops reading at the limit', () => {
    const limits = { nodes: 1_000, tagAttributes: 50, openElements: 100 }
    expect(parseMarkup('<p>x</p>'.repeat(900), limits)).not.toBeNull()
    expect(parseMarkup('<p>x</p>'.repeat(1_100), limits)).toBeNull()
  })
})

describe('ordinary large markup', () => {
  const svg = '<svg viewBox="0 0 1 1"><g><path d="M0 0h1"></path></g></svg>'

  it.each([
    ['a long document', '<p>x</p>'.repeat(20_000)],
    ['a long document with inline svg', `${'<p>x</p>'.repeat(2_000)}${svg.repeat(50)}`],
    [
      'unclosed list items and cells',
      `<ul>${'<li>x'.repeat(2_000)}</ul><table>${'<tr><td>x<td>y'.repeat(1_000)}</table>`,
    ],
    ['a long article', `<article>${'<p>x</p>\n'.repeat(1_200)}</article>`],
    ['long text in one font element', `<font>${'line<br>'.repeat(1_200)}</font>`],
    ['a long centred block', `<center>${'line<br>'.repeat(1_200)}</center>`],
    [
      'a large table of styled cells',
      `<table>${`<tr>${'<td style="color:red" class="c"><p>x</p></td>'.repeat(8)}</tr>`.repeat(1_000)}</table>`,
    ],
    ['unclosed paragraphs', '<p>x'.repeat(5_000)],
    [
      'a less-than sign inside a style',
      `<style>/* a<b */ .c{color:red}</style>${'<p>x</p>'.repeat(500)}`,
    ],
    ['Word markup', '<p class=MsoNormal><span style="x">a<o:p></o:p></span></p>'.repeat(1_000)],
  ])('accepts %s', (_name, html) => {
    expect(isMarkupTooCostly(html)).toBe(false)
  })

  it('keeps an svg in a large email', () => {
    const rows = '<tr><td class="c">x</td></tr>'.repeat(300)
    const html = `<html><head><title>Hi</title><style><!-- .c{color:red} --></style></head><body><!--[if mso]><table><tr><td><![endif]-->${svg}<table>${rows}</table><!--[if mso]></td></tr></table><![endif]--></body></html>`
    const clean = sanitizeEmailHtml(html)
    expect(clean).toContain('<path d="M0 0h1">')
    expect(clean).toContain('class="c"')
  })
})
