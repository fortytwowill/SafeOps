// Bounds what an HTML string costs to parse, without parsing it. The HTML
// parser is linear for closed markup, but unclosed formatting tags, deep
// nesting and many attributes on one tag make a small string take seconds, and
// every sanitizer runs in the process that serves all tenants.

// An unclosed formatting element is re-created, attributes and all, in every
// later block. Closed ones (any number of links) do not count.
const MAX_OPEN_FORMATTING_ATTRIBUTES = 20
const FORMATTING_TAGS = new Set('a b big code em font i nobr s small strike strong tt u'.split(' '))
// Parse time also grows with nesting; editor lists stay well under this.
const MAX_DEPTH = 100
// The parser compares each attribute with every earlier one on its element
// (repeated <body> tags merge into one), so attributes are capped as well.
const MAX_TAG_ATTRIBUTES = 50
// Tags, attributes and re-created formatting elements in one document: about
// ten times a 500-row table, and roughly a third of a second to parse.
const MAX_WORK = 100_000
// Below this many tags no structure is slow, so markup the scan cannot follow
// (old documents with unclosed paragraphs, embedded SVG) is still accepted.
const MAX_UNSCANNED_TAGS = 500

const HTML_TAG = /<\/?[a-z]/gi
const OPENING_TAG = /<[a-z][^\t\n\f\r />]*/gi
const MARKUP_START = /<(?:!--|[!?]|\/(?![a-z])|(\/?)([a-z][^\t\n\f\r />]*))/gi
const TAG_PART =
  /[\t\n\f\r /]*(?:(>)|[^\t\n\f\r />][^\t\n\f\r />=]*(?:[\t\n\f\r ]*=[\t\n\f\r ]*(?:"[^"]*"|'[^']*'|[^\t\n\f\r >"'][^\t\n\f\r >]*))?)/y
const COMMENT_END = /--!?>/g
const VOID_TAGS = new Set(
  'area base br col embed hr img input keygen link meta param source track wbr'.split(' '),
)
const RAW_TEXT_TAGS = new Set(
  'style title script textarea xmp iframe noembed noframes noscript'.split(' '),
)
// Foreign content nests differently, and plaintext never ends.
const UNSCANNABLE_TAGS = new Set(['svg', 'math', 'plaintext'])

/** Where a comment or tag ends, and how many attributes the tag carries. */
function readMarkup(html: string, match: RegExpExecArray): { end: number; attributes: number } {
  let attributes = 0
  if (match[0] === '<!--') {
    COMMENT_END.lastIndex = match.index + 2
    return { end: COMMENT_END.exec(html) ? COMMENT_END.lastIndex : Infinity, attributes }
  }
  if (match[2] === undefined) {
    const end = html.indexOf('>', match.index + 2)
    return { end: end === -1 ? Infinity : end + 1, attributes }
  }
  return readAttributes(html, match.index + match[0].length)
}

function readAttributes(html: string, start: number): { end: number; attributes: number } {
  let attributes = 0
  TAG_PART.lastIndex = start
  for (let part = TAG_PART.exec(html); part; part = TAG_PART.exec(html)) {
    if (part[1]) return { end: TAG_PART.lastIndex, attributes }
    if (++attributes > MAX_TAG_ATTRIBUTES) break
  }
  return { end: Infinity, attributes }
}

/**
 * Count the attributes and the parser's work without parsing, or return null
 * when one tag, the nesting or the open formatting attributes are past their
 * limit, or when the scan cannot tell markup from text. Open elements are an
 * upper bound: a closing tag only counts when it matches the innermost one.
 */
export function scanMarkup(html: string): { attributes: number; work: number } | null {
  const open: { name: string; formatting: number }[] = []
  let openFormatting = 0
  let openFormattingAttributes = 0
  let ignoreBefore = 0
  let attributes = 0
  let work = 0
  let rawText: string | null = null
  for (const match of html.matchAll(MARKUP_START)) {
    const outside = match.index >= ignoreBefore
    const name = match[2]?.toLowerCase()
    if (rawText !== null) {
      // Whether the parser reads this as text or as markup depends on where the
      // element sits. Both agree only on plain text, or one comment around it.
      if (!outside || (match[0] !== '<!--' && !(match[1] && name === rawText))) return null
      if (name !== undefined) rawText = null
    }
    if (!outside) continue
    const markup = readMarkup(html, match)
    if (markup.attributes > MAX_TAG_ATTRIBUTES) return null
    ignoreBefore = markup.end
    attributes += markup.attributes
    work += 1 + markup.attributes
    if (name === undefined) continue
    if (match[1]) {
      if (open.at(-1)?.name !== name) continue
      openFormattingAttributes -= open.pop()!.formatting
      if (FORMATTING_TAGS.has(name)) openFormatting -= 1
      continue
    }
    work += openFormatting + openFormattingAttributes
    if (VOID_TAGS.has(name)) continue
    if (UNSCANNABLE_TAGS.has(name)) return null
    if (RAW_TEXT_TAGS.has(name)) rawText = name
    const isFormatting = FORMATTING_TAGS.has(name)
    const formatting = isFormatting ? markup.attributes : 0
    if (isFormatting) openFormatting += 1
    openFormattingAttributes += formatting
    if (
      open.push({ name, formatting }) > MAX_DEPTH ||
      openFormattingAttributes > MAX_OPEN_FORMATTING_ATTRIBUTES
    ) {
      return null
    }
  }
  return { attributes, work }
}

export function countTags(html: string): number {
  return html.match(HTML_TAG)?.length ?? 0
}

/** Whether parsing this document or email could hold up the process. */
export function isMarkupTooCostly(html: string): boolean {
  const cost = scanMarkup(html)
  if (cost) return cost.work > MAX_WORK
  if (countTags(html) > MAX_UNSCANNED_TAGS) return true
  for (const match of html.matchAll(OPENING_TAG)) {
    const { attributes } = readAttributes(html, match.index + match[0].length)
    if (attributes > MAX_TAG_ATTRIBUTES) return true
  }
  return false
}
