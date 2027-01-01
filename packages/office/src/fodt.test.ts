import { describe, expect, it } from 'vitest'
import { replaceTextInFodt } from './fodt'

const wrap = (body: string) =>
  `<?xml version="1.0" encoding="UTF-8"?><office:document><office:body><office:text>${body}</office:text></office:body></office:document>`

describe('replaceTextInFodt', () => {
  it('replaces a match inside a single text run', () => {
    const fodt = wrap('<text:p>Wear a hard hat on site.</text:p>')
    const { fodt: out, results } = replaceTextInFodt(fodt, [
      { find: 'hard hat', replace: 'Type II hard hat' },
    ])
    expect(results).toEqual([{ find: 'hard hat', count: 1 }])
    expect(out).toContain('Wear a Type II hard hat on site.')
  })

  it('replaces a match spanning formatting runs and keeps the markup', () => {
    const fodt = wrap(
      '<text:p>Contact the <text:span text:style-name="T1">safety</text:span> office today.</text:p>',
    )
    const { fodt: out, results } = replaceTextInFodt(fodt, [
      { find: 'Contact the safety office', replace: 'Call the HSE coordinator' },
    ])
    expect(results[0]).toEqual({ find: 'Contact the safety office', count: 1 })
    expect(out).toContain('Call the HSE coordinator')
    // The emptied span stays structurally valid.
    expect(out).toContain('<text:span text:style-name="T1">')
    expect(out).toContain(' today.')
  })

  it('replaces every occurrence and reports the count', () => {
    const fodt = wrap('<text:p>site check</text:p><text:p>Another site check here.</text:p>')
    const { fodt: out, results } = replaceTextInFodt(fodt, [
      { find: 'site check', replace: 'site inspection' },
    ])
    expect(results[0]!.count).toBe(2)
    expect(out).not.toContain('site check')
    expect(out.match(/site inspection/g)).toHaveLength(2)
  })

  it('does not cross paragraph boundaries', () => {
    const fodt = wrap('<text:p>end of one</text:p><text:p>start of two</text:p>')
    const { results } = replaceTextInFodt(fodt, [{ find: 'one start', replace: 'x' }])
    expect(results[0]!.count).toBe(0)
  })

  it('reports 0 for text that is not in the document', () => {
    const fodt = wrap('<text:p>Hello world.</text:p>')
    const { fodt: out, results } = replaceTextInFodt(fodt, [{ find: 'missing', replace: 'x' }])
    expect(results[0]!.count).toBe(0)
    expect(out).toBe(fodt)
  })

  it('matches through <text:s/>, <text:tab/> and <text:line-break/> whitespace', () => {
    const fodt = wrap(
      '<text:p>Column A<text:tab/>Column B<text:s text:c="2"/>end<text:line-break/>next line</text:p>',
    )
    const { fodt: out, results } = replaceTextInFodt(fodt, [
      { find: 'Column A\tColumn B', replace: 'Merged header' },
      { find: 'end\nnext', replace: 'end continued' },
    ])
    expect(results).toEqual([
      { find: 'Column A\tColumn B', count: 1 },
      { find: 'end\nnext', count: 1 },
    ])
    expect(out).toContain('Merged header')
    expect(out).toContain('end continued')
    expect(out).not.toContain('<text:tab/>')
    expect(out).not.toContain('<text:line-break/>')
  })
  it('preserves source whitespace while encoding replacement spaces structurally', () => {
    const fodt = wrap('<text:p>left\\t  middle right</text:p>')
    const { fodt: out } = replaceTextInFodt(fodt, [{ find: 'middle', replace: 'new  text' }])
    expect(out).toContain('left\\t  new <text:s/>text right')
  })

  it('preserves source whitespace elements when an edit only consumes part of them', () => {
    const fodt = wrap('<text:p>A<text:s text:c="2"/>B</text:p>')
    const { fodt: out, results } = replaceTextInFodt(fodt, [{ find: 'A ', replace: 'X' }])
    expect(results[0]!.count).toBe(1)
    expect(out).toBe(wrap('<text:p>X<text:s/>B</text:p>'))
  })

  it('leaves untouched source tab, space and line-break elements raw around an edit', () => {
    const fodt = wrap(
      '<text:p><text:tab/>find<text:s text:c="2"/>middle<text:line-break/>end</text:p>',
    )
    const { fodt: out } = replaceTextInFodt(fodt, [{ find: 'find', replace: 'new  text' }])
    expect(out).toBe(
      wrap(
        '<text:p><text:tab/>new <text:s/>text<text:s text:c="2"/>middle<text:line-break/>end</text:p>',
      ),
    )
  })

  it('edits only text paragraphs, not metadata or embedded binary data', () => {
    const fodt =
      '<?xml version="1.0"?><office:document>' +
      '<office:meta><dc:title>find</dc:title></office:meta>' +
      '<office:body><office:text><text:p>find here</text:p></office:text></office:body>' +
      '<office:binary-data>find base64</office:binary-data></office:document>'
    const { fodt: out, results } = replaceTextInFodt(fodt, [{ find: 'find', replace: 'new' }])
    expect(results).toEqual([{ find: 'find', count: 1 }])
    expect(out).toContain('<dc:title>find</dc:title>')
    expect(out).toContain('<office:binary-data>find base64</office:binary-data>')
    expect(out).toContain('<text:p>new here</text:p>')
  })

  it('does not join adjacent paragraphs in the search stream', () => {
    const fodt = wrap('<text:p>end of one</text:p><text:p>start of two</text:p>')
    const { results } = replaceTextInFodt(fodt, [{ find: 'onestart', replace: 'x' }])
    expect(results[0]!.count).toBe(0)
  })

  it('does not convert untouched source tabs or line breaks into FODT elements', () => {
    const sourceWhitespace = String.fromCharCode(9, 10)
    const fodt = wrap(`<text:p>before${sourceWhitespace}find after</text:p>`)
    const { fodt: out } = replaceTextInFodt(fodt, [{ find: 'find', replace: 'new  text' }])
    expect(out).toContain(`before${sourceWhitespace}new <text:s/>text after`)
    expect(out).not.toContain('<text:tab/>')
    expect(out).not.toContain('<text:line-break/>')
  })

  it('serializes replacement tabs and line breaks as FODT whitespace elements', () => {
    const fodt = wrap('<text:p>START END</text:p>')
    const { fodt: out } = replaceTextInFodt(fodt, [
      { find: 'START END', replace: 'START\tEND\nNEXT' },
    ])
    expect(out).toContain('START<text:tab/>END<text:line-break/>NEXT')
    expect(out).not.toContain('START\tEND\nNEXT')
  })

  it('decodes entities in the source and re-encodes the replacement', () => {
    const fodt = wrap('<text:p>Safety &amp; Health rules</text:p>')
    const { fodt: out, results } = replaceTextInFodt(fodt, [
      { find: 'Safety & Health', replace: 'Health & Safety <priority>' },
    ])
    expect(results[0]!.count).toBe(1)
    expect(out).toContain('Health &amp; Safety &lt;priority&gt; rules')
  })

  it('does not loop when the replacement contains the find string', () => {
    const fodt = wrap('<text:p>rule rule</text:p>')
    const { fodt: out, results } = replaceTextInFodt(fodt, [
      { find: 'rule', replace: 'rule (updated)' },
    ])
    expect(results[0]!.count).toBe(2)
    expect(out).toContain('rule (updated) rule (updated)')
  })

  it('applies sequential edits where a later find matches earlier output', () => {
    const fodt = wrap('<text:p>alpha beta</text:p>')
    const { fodt: out, results } = replaceTextInFodt(fodt, [
      { find: 'alpha', replace: 'gamma' },
      { find: 'gamma beta', replace: 'delta' },
    ])
    expect(results.map((r) => r.count)).toEqual([1, 1])
    expect(out).toContain('<text:p>delta</text:p>')
  })

  it('preserves a legal greater-than character inside a quoted XML attribute', () => {
    const fodt = wrap('<text:p><text:span text:style-name="a>b">HELLO</text:span></text:p>')
    const { fodt: out, results } = replaceTextInFodt(fodt, [{ find: 'HELLO', replace: 'NEW' }])
    expect(results).toEqual([{ find: 'HELLO', count: 1 }])
    expect(out).toContain('<text:span text:style-name="a>b">NEW</text:span>')
  })

  it('preserves processing instructions, comments, and doctype subsets while scanning', () => {
    const fodt =
      '<?xml version="1.0"?><!DOCTYPE office:document [<!ENTITY gt ">">]><!-- a > b -->' +
      '<office:document><text:p>HELLO</text:p></office:document>'
    const { fodt: out } = replaceTextInFodt(fodt, [{ find: 'HELLO', replace: 'NEW' }])
    expect(out).toBe(
      '<?xml version="1.0"?><!DOCTYPE office:document [<!ENTITY gt ">">]><!-- a > b -->' +
        '<office:document><text:p>NEW</text:p></office:document>',
    )
  })

  it('ignores empty find strings', () => {
    const fodt = wrap('<text:p>text</text:p>')
    const { results } = replaceTextInFodt(fodt, [{ find: '', replace: 'x' }])
    expect(results[0]!.count).toBe(0)
  })

  it('replaces a very common string in a large document without stalling', () => {
    const fodt = wrap('<text:p>see the tree</text:p>'.repeat(20_000))
    const started = performance.now()
    const { fodt: out, results } = replaceTextInFodt(fodt, [{ find: 'e', replace: 'E' }])
    expect(performance.now() - started).toBeLessThan(5_000)
    expect(results[0]!.count).toBe(100_000)
    expect(out).toBe(wrap('<text:p>sEE thE trEE</text:p>'.repeat(20_000)))
  }, 20_000)

  it('handles several matches that start, end and span in the same runs', () => {
    const fodt = wrap('<text:p>ab<text:span>ab-a</text:span>b<text:s text:c="2"/>ab</text:p>')
    const { fodt: out, results } = replaceTextInFodt(fodt, [{ find: 'ab', replace: 'X' }])
    expect(results[0]!.count).toBe(4)
    expect(out).toBe(wrap('<text:p>X<text:span>X-X</text:span><text:s text:c="2"/>X</text:p>'))
  })

  it('refuses edits that would multiply the document', () => {
    const fodt = wrap(`<text:p>${'e'.repeat(10_000)}</text:p>`)
    expect(() => replaceTextInFodt(fodt, [{ find: 'e', replace: 'x'.repeat(8_000) }])).toThrow(
      'too much text',
    )
  })
})
