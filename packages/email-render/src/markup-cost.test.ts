import { describe, expect, it } from 'vitest'
import { sanitizeEmailFragment, sanitizeEmailHtml } from './index'
import { isMarkupTooCostly } from './markup-cost'

const block = '<table><tr><td class="c">x</td></tr></table>'.repeat(200)

describe('email markup parse cost', () => {
  it.each([
    ['unclosed formatting', '<b>x'.repeat(5_000)],
    ['deep nesting', '<div>'.repeat(5_000)],
    // The parser ends the title first, so the comment it opens hides nothing.
    ['tags hidden behind raw text', `<title><!--</title>${'<b>x'.repeat(5_000)}`],
    [
      'closing tags the parser ignores',
      `<title><a b="</title><!--">${'<b></a></b>'.repeat(5_000)}`,
    ],
  ])('refuses %s', (_name, html) => {
    expect(() => sanitizeEmailHtml(html)).toThrow(/too complex/)
    expect(() => sanitizeEmailFragment(html)).toThrow(/too complex/)
  })

  it('accepts large designs with styles, a title and Outlook comments', () => {
    const html = `<html><head><title>Hi</title><style><!-- .c{color:red} --></style></head><body>${`<!--[if mso]><table><tr><td><![endif]-->${block}<!--[if mso]></td></tr></table><![endif]-->`.repeat(40)}</body></html>`
    expect(isMarkupTooCostly(html)).toBe(false)
    expect(sanitizeEmailHtml(html)).toContain('class="c"')
  })
})
