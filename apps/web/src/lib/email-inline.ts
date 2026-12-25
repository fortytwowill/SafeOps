import 'server-only'

import juice from 'juice'

// Inlining copies a rule's declarations onto every element it matches, so one large rule over many
// elements can exhaust the heap. A design over 1,000,000 inlined characters cannot be saved anyway.
const MAX_PROJECTED_STYLE_CHARS = 5_000_000

class EmailDesignTooLargeError extends Error {}

type Declaration = { name: string; value: string }
type JuiceUtils = { utils: { parseCSS(css: string): [string, Declaration[]][] } }
// juice's index.d.ts leaves out `utils`, which holds the parser juice itself uses.
const untypedJuice: unknown = juice
const { utils } = untypedJuice as JuiceUtils

/** Throw when the style text juice is about to write could be too large. */
function assertInlinedSizeBounded($: Parameters<typeof juice.juiceDocument>[0]) {
  const elements: { attribs: Record<string, string> }[] = $('*').toArray()
  const targets = new Map<string, number>()
  for (const { attribs } of elements) {
    const names = new Set(attribs.class?.split(/\s+/).map((name) => `.${name}`))
    if (attribs.id) names.add(`#${attribs.id}`)
    for (const name of names) targets.set(name, (targets.get(name) ?? 0) + 1)
  }

  // The same CSS, read by the same parser, that juice inlines.
  const css = $('style:not([data-embed])')
    .toArray()
    .map((style: unknown) => $(style).text())
    .join('\n')
  const sizes = new Map<Declaration[], number>()
  let projected = 0
  for (const [selector, declarations] of utils.parseCSS(css)) {
    let size = sizes.get(declarations)
    if (size === undefined) {
      size = declarations.reduce((sum, d) => sum + d.name.length + d.value.length + 3, 0)
      sizes.set(declarations, size)
    }
    // A lone #id or .class rule (what the builder writes) reaches only its own elements.
    const matches = /^[#.][\w-]+$/.test(selector) ? (targets.get(selector) ?? 0) : elements.length
    projected += matches * size
    if (projected > MAX_PROJECTED_STYLE_CHARS) {
      throw new EmailDesignTooLargeError(
        'The email design has too many styles to apply. Remove some styles or blocks.',
      )
    }
  }
}

// juice() looks this up on each call, which gives the check juice's own parsed document.
const juiceDocument = juice.juiceDocument
juice.juiceDocument = (document, options) => {
  assertInlinedSizeBounded(document)
  return juiceDocument(document, options)
}

// Inline a builder's <style> rules onto each element's style="" attribute.
// GrapesJS keeps authored styles in getCss() (keyed by generated ids like
// #iltl), so the editor serializes `<style>${getCss()}</style>${getHtml()}` —
// but email clients (Gmail/Outlook) strip <style> blocks, so for EMAIL the CSS
// must be inlined onto each element to survive. (PDF renders in Chromium where
// a <style> block is fine, so PDF does NOT juice.)
//
// MUST run on the raw fullHtml BEFORE expandRepeatMarkers turns `data-each` rows
// into {{#each}} blocks — juice parses HTML with cheerio and would choke on the
// handlebars block syntax. juice() only inlines embedded <style>; it performs no
// network/file access (that is juiceResources/juiceFile), so it is safe + sync.
export function inlineEmailCss(html: string): string {
  if (!html.includes('<style')) return html
  try {
    // Substituting var() would multiply the output past what was measured.
    return juice(html, { resolveCSSVariables: false })
  } catch (error) {
    if (error instanceof EmailDesignTooLargeError) throw error
    // Never block a save on an inliner edge case — fall back to the raw html
    // (still carries the <style> block, which many clients honor).
    return html
  }
}
