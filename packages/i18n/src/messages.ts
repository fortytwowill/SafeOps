import { brandCopy } from '@beaconhs/safeops-brand'
import { formatSystemMessage } from './catalog-translator'
import type { AppLocale } from './index'
import en from './messages/en.json'
import es from './messages/es.json'
import fr from './messages/fr.json'
import safeopsEn from './messages/safeops/en.json'
import safeopsEs from './messages/safeops/es.json'
import safeopsFr from './messages/safeops/fr.json'
import { systemMessageKey } from './system-key'

export { systemMessageKey } from './system-key'
export { createCatalogTranslator, formatSystemMessage } from './catalog-translator'

export type AppMessages = typeof en & typeof safeopsEn
type SystemMessageValues = Readonly<Record<string, unknown>>

// Upstream catalogues stay untouched; SafeOps keys and translations live in
// ./messages/safeops/*.json and win over upstream on a clash (docs/adr/0008).
const upstreamByLocale = { en, es, fr } as const
const overlayByLocale = { en: safeopsEn, es: safeopsEs, fr: safeopsFr } as const

const merged = new Map<AppLocale, AppMessages>()

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Overlay wins; every string leaf is rendered under the SafeOps name. */
function mergeBranded(base: unknown, overlay: unknown): unknown {
  if (isRecord(base) || isRecord(overlay)) {
    const result: Record<string, unknown> = {}
    const baseRecord = isRecord(base) ? base : {}
    const overlayRecord = isRecord(overlay) ? overlay : {}
    for (const key of Object.keys(baseRecord)) {
      result[key] = mergeBranded(baseRecord[key], overlayRecord[key])
    }
    for (const key of Object.keys(overlayRecord)) {
      if (!(key in baseRecord)) result[key] = mergeBranded(undefined, overlayRecord[key])
    }
    return result
  }
  const value = overlay ?? base
  return typeof value === 'string' ? brandCopy(value) : value
}

/** The merged catalogue is built once per locale; callers receive the same object every time. */
export function getAppMessages(locale: AppLocale): AppMessages {
  let messages = merged.get(locale)
  if (!messages) {
    messages = mergeBranded(upstreamByLocale[locale], overlayByLocale[locale]) as AppMessages
    merged.set(locale, messages)
  }
  return messages
}

/** Label for a stored enum value, for text built outside next-intl (emails). */
export function systemEnumLabel(locale: AppLocale, value: string): string {
  const labels: Record<string, string> = getAppMessages(locale).StatusLabels
  return Object.hasOwn(labels, value) ? labels[value]! : value.replace(/_/g, ' ')
}

/** Translate known first-party copy; tenant/user-authored values pass through. */
export function translateSystemCopy(
  locale: AppLocale,
  source: string,
  values: SystemMessageValues = {},
): string {
  const key = systemMessageKey(source) as keyof AppMessages['Generated']
  const message = getAppMessages(locale).Generated[key]
  return formatSystemMessage(message ?? brandCopy(source), values)
}

export function createSystemTranslator(locale: AppLocale) {
  return (source: string, values?: SystemMessageValues) =>
    translateSystemCopy(locale, source, values)
}

/** First-party copy as data, so it can be stored in a queue payload and translated where it is read. */
export type SystemCopy = {
  source: string
  /** A `{ copy }` value is itself translated; any other value is inserted as is. */
  values?: Record<string, string | number | { copy: string }>
}

export function renderSystemCopy(locale: AppLocale, copy: SystemCopy): string {
  const values: Record<string, unknown> = {}
  for (const [name, value] of Object.entries(copy.values ?? {})) {
    values[name] = typeof value === 'object' ? translateSystemCopy(locale, value.copy) : value
  }
  return translateSystemCopy(locale, copy.source, values)
}

/**
 * `{ en, fr, es }` for first-party copy that is stored (seed templates). Throws when a translation is
 * missing, so a seed cannot silently ship English in a French tenant. Server-only: it carries the
 * full catalogues.
 */
export function localized(source: string): Record<AppLocale, string> {
  const key = systemMessageKey(source)
  const entry = (locale: AppLocale) => {
    if (locale === 'en') return brandCopy(source)
    const value = (getAppMessages(locale).Generated as Record<string, string | undefined>)[key]
    if (value === undefined) throw new Error(`No ${locale} translation for: ${source}`)
    return value
  }
  return { en: entry('en'), fr: entry('fr'), es: entry('es') }
}

const RESPONSE_LANGUAGE: Record<AppLocale, string> = {
  en: 'Respond in English.',
  fr: 'Respond in Canadian French (français québécois).',
  es: 'Respond in Latin American Spanish.',
}

/** The sentence that makes a model answer in the reader's language. */
export function responseLanguageDirective(locale: AppLocale): string {
  return `${RESPONSE_LANGUAGE[locale]} Use the user's language if they write in another one.`
}
