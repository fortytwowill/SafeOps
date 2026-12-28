// Bounds what sanitizing an HTML string costs before a DOM is built for it.
// Every sanitizer runs in the process that serves all tenants, and a small
// string can take jsdom minutes. The markup is read by the same parser jsdom
// uses, so what is measured here is the tree jsdom would build.

import { parseMarkup } from '#parse-markup'

/** The part of a parse5 or DOM node that the measurement reads. */
export type MarkupNode = {
  nodeName: string
  childNodes?: ArrayLike<MarkupNode>
  /** parse5 */
  attrs?: ArrayLike<unknown>
  /** DOM */
  attributes?: ArrayLike<unknown>
  /** What a <template> holds. */
  content?: MarkupNode
}

export type MarkupLimits = { nodes: number; tagAttributes: number; openElements: number }

// Levels below <html>. Editor lists and nested email tables stay well under it,
// and the sanitizers recurse once per level.
const MAX_DEPTH = 256
// About 25,000 paragraphs, or a table of 8,000 styled cells: about 0.3 s
// of sanitizing.
const MAX_WORK = 60_000
const LIMITS: MarkupLimits = {
  nodes: MAX_WORK,
  // Comparing attributes is quadratic within one tag.
  tagAttributes: 50,
  openElements: 2 * MAX_DEPTH,
}
// The sanitizers keep these. Any other element may be unwrapped: DOMPurify then
// copies its children, once for each unwrapped level, and jsdom re-reads the
// whole child list for each one.
const KEPT_TAGS = new Set(
  (
    'html body p br div span strong b em i u s strike del mark small sub sup h1 h2 h3 h4 h5 h6 ' +
    'blockquote pre code ul ol li a table caption colgroup col thead tbody tfoot tr th td'
  ).split(' '),
)
// jsdom compares each of these with all the others.
const PAIRED_TAGS = new Set('input option optgroup'.split(' '))
// So many comparisons cost as much as one unit of work.
const PAIRS_PER_WORK = 40
const UNWRAPPED_PAIRS_PER_WORK = 200

/** Whether sanitizing this document or email could hold up the process. */
export function isMarkupTooCostly(html: string): boolean {
  const root = parseMarkup(html, LIMITS)
  if (!root) return true
  let work = 0
  let paired = 0
  let elements = 0
  let hasSlot = false
  const pending = [{ node: root, depth: 0, unwrapped: 0 }]
  for (let next = pending.pop(); next; next = pending.pop()) {
    const { node, depth, unwrapped } = next
    const children = [node.content, ...Array.from(node.childNodes ?? [])]
    const attributes = (node.attrs ?? node.attributes)?.length ?? 0
    const name = node.nodeName.toLowerCase()
    const isElement = !name.startsWith('#')
    if (isElement) elements += 1
    if (PAIRED_TAGS.has(name)) paired += 1
    if (name === 'slot') hasSlot = true
    // Reaching a node takes longer the deeper it is.
    work += (isElement ? 2 : 0) + attributes / 4 + depth / 32 + unwrapped
    const mayUnwrap = isElement && !KEPT_TAGS.has(name)
    if (mayUnwrap) work += children.length ** 2 / UNWRAPPED_PAIRS_PER_WORK
    if (
      depth > MAX_DEPTH + 1 ||
      attributes > LIMITS.tagAttributes ||
      // With a slot anywhere, jsdom walks the document for each element it adds.
      work + (hasSlot ? elements : paired) ** 2 / PAIRS_PER_WORK > MAX_WORK
    ) {
      return true
    }
    for (const child of children) {
      if (child) {
        pending.push({ node: child, depth: depth + 1, unwrapped: unwrapped + (mayUnwrap ? 1 : 0) })
      }
    }
  }
  return false
}
