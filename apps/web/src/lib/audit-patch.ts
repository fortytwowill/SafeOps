import { isDeepStrictEqual } from 'node:util'

/** The fields a patch really changes, for the audit log. Null when it changes nothing. */
export function auditedPatch(
  row: Record<string, unknown>,
  patch: Record<string, unknown>,
): { before: Record<string, unknown>; after: Record<string, unknown> } | null {
  const changed = Object.keys(patch).filter((key) => !isDeepStrictEqual(row[key], patch[key]))
  if (changed.length === 0) return null
  const only = (source: Record<string, unknown>) =>
    Object.fromEntries(changed.map((key) => [key, source[key]]))
  return { before: only(row), after: only(patch) }
}
