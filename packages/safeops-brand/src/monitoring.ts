// What may leave the platform in an error report or a log line. Sentry's own
// `dataCollection` switches do not cover the message of an error, the path of a
// URL, or console lines, and those can hold record values and link tokens.

const EMAIL = /[^\s@<>"'(),;:]+@[^\s@<>"'(),;:]+\.[a-z]{2,}/gi
/** The query or fragment of a URL: `?cap=…`, `#token=…`. */
const URL_PARAMETERS = /[?#][^\s"'<>)=]*=[^\s"'<>)]*/g
const PATH_SEGMENT = /(?<=\/)[\w.~%-]{16,}(?=[/?#\s"'<>),]|$)/g

/** One line of text without SQL parameters, rejected values, addresses, or link tokens. */
export function scrubText(text: string): string {
  return text
    .replace(/Failed query:[\s\S]*/, 'Failed query (details removed)')
    .replace(/(invalid input (?:syntax|value) for [^:]*):[\s\S]*/, '$1')
    .replace(EMAIL, '[email]')
    .replace(URL_PARAMETERS, '')
    .replace(PATH_SEGMENT, (part) => (/\d/.test(part) || part.length >= 32 ? '[id]' : part))
}

// Source positions hold no tenant data, and the SDK keeps live objects in its own metadata.
const UNTOUCHED = new Set(['stacktrace', 'debug_meta', 'sdk', 'sdkProcessingMetadata'])

function scrubValue(value: unknown, depth: number): unknown {
  if (typeof value === 'string') return scrubText(value)
  if (typeof value !== 'object' || value === null) return value
  if (depth > 10) return '[removed]'
  if (Array.isArray(value)) return value.map((item) => scrubValue(item, depth + 1))
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [
      key,
      UNTOUCHED.has(key) ? item : scrubValue(item, depth + 1),
    ]),
  )
}

/** The hooks every `Sentry.init` in this repository must be given. */
export const MONITORING_SCRUBBERS = {
  beforeSend: <T>(event: T): T => scrubValue(event, 0) as T,
  beforeSendSpan: <T>(span: T): T => scrubValue(span, 0) as T,
  beforeBreadcrumb: <T extends { category?: string }>(breadcrumb: T): T | null =>
    breadcrumb.category === 'console' ? null : (scrubValue(breadcrumb, 0) as T),
}
