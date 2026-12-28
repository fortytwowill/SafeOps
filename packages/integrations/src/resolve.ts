// Shared {{token}} resolution over an Item namespace. Two flavours:
//   resolveValue — a mapped value that may be a literal (string/number/bool/null)
//     or a "{{token}}". A whole-string single token keeps its source type, so
//     "{{hours}}" → number and "{{department}}" → number|null. This is what SQL
//     column maps and Sheets cells use.
//   resolveText — pure-string interpolation for templates (HTTP/Slack/email
//     bodies): every {{token}} becomes text, unknown tokens become ''. Pass an
//     encoder when the text is read as something else (JSON, a form, a URL).

import type { Item, Scalar } from './types'

const SINGLE = /^\{\{\s*([\w.]+)\s*\}\}$/
const ANY = /\{\{\s*([\w.]+)\s*\}\}/g

export function resolveValue(expr: unknown, item: Item): Scalar {
  if (expr === null) return null
  if (typeof expr === 'number') return Number.isFinite(expr) ? expr : null
  if (typeof expr === 'boolean') return expr
  if (typeof expr !== 'string') return null
  const single = expr.match(SINGLE)
  if (single) {
    const key = single[1]
    const v = key ? item[key] : undefined
    return v === undefined ? null : v
  }
  if (!expr.includes('{{')) return expr
  return resolveText(expr, item)
}

export function resolveText(
  tpl: string,
  item: Item,
  encode: (text: string, key: string) => string = (text) => text,
): string {
  return tpl.replace(ANY, (_, k: string) => {
    const v = item[k]
    return v === undefined || v === null ? '' : encode(String(v), k)
  })
}

/** Text for the inside of a JSON string literal; numbers and booleans are unchanged. */
export function encodeJsonText(text: string): string {
  return JSON.stringify(text).slice(1, -1)
}

/**
 * Resolve an authored URL. A record value fills one path segment, query value or
 * host label. It cannot add a segment, step up a folder or choose another host,
 * because the request carries the connection's credential.
 */
export function resolveUrl(tpl: string, item: Item): string {
  const authority = /^\s*[^/?#]*(?:\/\/[^/?#]*)?/.exec(tpl)?.[0] ?? ''
  const origin = resolveText(authority, item, (text) => {
    if (!/^[a-z0-9-]+$/i.test(text)) {
      throw new Error('A record value cannot set the host of the request URL.')
    }
    return text
  })
  const rest = resolveText(tpl.slice(authority.length), item, encodeURIComponent)
  if (/(?:^|\/)\.{1,2}(?:\/|$)/.test(rest.split(/[?#]/)[0]!)) {
    throw new Error('A record value cannot change the path of the request URL.')
  }
  return origin + rest
}
