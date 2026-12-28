// Server side: the parser jsdom itself uses, stopped as soon as the document is
// past a limit. Its own tree is plain objects, so this costs a fraction of
// what jsdom needs for the same markup.

import { defaultTreeAdapter, Parser, type DefaultTreeAdapterMap } from 'parse5'
import type { MarkupLimits, MarkupNode } from './markup-cost'

// Attributes on one tag are only visible between writes, and comparing them is
// quadratic, so the markup is written in pieces.
const CHUNK_CHARS = 1_024

class TooCostly extends Error {}

export function parseMarkup(html: string, limits: MarkupLimits): MarkupNode | null {
  let nodes = 0
  const charge = (attributes: number) => {
    nodes += 1 + attributes
    if (
      nodes > limits.nodes ||
      attributes > limits.tagAttributes ||
      parser.openElements.stackTop > limits.openElements
    ) {
      throw new TooCostly()
    }
  }
  const parser = new Parser<DefaultTreeAdapterMap>({
    // jsdom does not run scripts here, so <noscript> holds markup.
    scriptingEnabled: false,
    treeAdapter: {
      ...defaultTreeAdapter,
      createElement(name, namespace, attributes) {
        charge(attributes.length)
        return defaultTreeAdapter.createElement(name, namespace, attributes)
      },
      createCommentNode(data) {
        charge(0)
        return defaultTreeAdapter.createCommentNode(data)
      },
      // Repeated <html> and <body> tags add their attributes to the first one.
      adoptAttributes(element, attributes) {
        defaultTreeAdapter.adoptAttributes(element, attributes)
        charge(element.attrs.length)
      },
    },
  })
  const { tokenizer } = parser
  try {
    for (let at = 0; at < html.length; at += CHUNK_CHARS) {
      tokenizer.write(html.slice(at, at + CHUNK_CHARS), at + CHUNK_CHARS >= html.length)
      const { currentToken } = tokenizer as unknown as {
        currentToken: { attrs?: unknown[] } | null
      }
      if ((currentToken?.attrs?.length ?? 0) > limits.tagAttributes) return null
    }
  } catch (error) {
    if (error instanceof TooCostly) return null
    throw error
  }
  return parser.document as MarkupNode
}
