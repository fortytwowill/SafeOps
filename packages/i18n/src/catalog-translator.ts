import { brandCopy } from '@beaconhs/safeops-brand'
import { systemMessageKey } from './system-key'

type SystemMessageValues = Readonly<Record<string, unknown>>

export function formatSystemMessage(message: string, values: SystemMessageValues): string {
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

/** Translate over a `Generated` map the caller already holds (the browser has only the client subset). */
export function createCatalogTranslator(generated: Readonly<Record<string, string>>) {
  return (source: string, values?: SystemMessageValues) =>
    formatSystemMessage(generated[systemMessageKey(source)] ?? brandCopy(source), values ?? {})
}
