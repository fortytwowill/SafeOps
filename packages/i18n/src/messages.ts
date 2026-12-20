import { brandCopy } from '@beaconhs/safeops-brand'
import type { AppLocale } from './index'
import en from './messages/en.json'
import es from './messages/es.json'
import fr from './messages/fr.json'
import safeopsEn from './messages/safeops/en.json'
import safeopsEs from './messages/safeops/es.json'
import safeopsFr from './messages/safeops/fr.json'
import { systemMessageKey } from './system-key'

export { systemMessageKey } from './system-key'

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

function formatSystemMessage(message: string, values: SystemMessageValues): string {
  let formatted = message.replace(/\{(value\d+)\}/g, (token, name: string) => {
    const value = values[name]
    return value === null || value === undefined ? token : String(value)
  })
  formatted = formatted.replace(/'(\{\{[^{}]+\}\})'/g, '$1')
  if (formatted.startsWith("'{") && formatted.endsWith("}'")) {
    formatted = formatted.slice(1, -1).replaceAll("''", "'")
  }
  return formatted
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
