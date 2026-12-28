import type { ConfigField } from './types'

const asText = (value: unknown) => (value ? String(value).trim() : '')

/**
 * The stored secrets that may still be used after a settings change. A secret
 * belongs to the server it was entered for: when a field marked
 * `secretDestination` changes, every stored secret has to be entered again.
 */
export function keepStoredSecrets<T>(
  fields: readonly ConfigField[],
  saved: Readonly<Record<string, unknown>>,
  next: Readonly<Record<string, unknown>>,
  secrets: Readonly<Record<string, T>>,
): Record<string, T> {
  const moved = fields.some(
    (field) => field.secretDestination && asText(saved[field.key]) !== asText(next[field.key]),
  )
  return moved ? {} : { ...secrets }
}
