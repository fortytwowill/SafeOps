// In the browser the sanitizer uses the native parser, which is fast and only
// ever holds up the person who wrote the markup.

import type { MarkupNode } from './markup-cost'

type NativeParser = { parseFromString(html: string, type: 'text/html'): MarkupNode }

export function parseMarkup(html: string): MarkupNode | null {
  const { DOMParser } = globalThis as unknown as { DOMParser: new () => NativeParser }
  return new DOMParser().parseFromString(html, 'text/html')
}
