// Every key SafeOps ships must have a French (Canada) and Spanish (Latin America) translation of its own in the
// overlays, not the upstream machine translation (docs/adr/0008, packages/i18n/src/messages/safeops/README.md).
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createTranslator } from 'next-intl'
import { describe, expect, it } from 'vitest'
import { collectWorklistKeys } from '../../scripts/safeops-worklist'
import { getAppMessages } from '@beaconhs/i18n/messages'
import terminology from '../../../../packages/i18n/src/messages/safeops/terminology.json'
import sameAsEnglish from '../../../../packages/i18n/src/messages/safeops/same-as-english.json'

const overlayDirectory = resolve(
  import.meta.dirname,
  '../../../../packages/i18n/src/messages/safeops',
)
const overlay = (locale: 'fr' | 'es') =>
  JSON.parse(readFileSync(resolve(overlayDirectory, `${locale}.json`), 'utf8')).Generated as Record<
    string,
    string
  >
// Argument names from `{value0}` and from the ICU form `{value0, plural, …}` a translation may use.
const placeholders = (value: string) =>
  [...new Set(Array.from(value.matchAll(/\{(value\d+)(?=[},])/g), (match) => match[1]!))].sort()
// A `{valueN}` right after a letter is a plural suffix; its translation rephrases and may drop it.
const hasPluralSuffix = (value: string) => /[A-Za-z]\{value\d+\}/.test(value)

describe('SafeOps translation coverage', () => {
  const keys = collectWorklistKeys()
  const english = getAppMessages('en').Generated as Record<string, string>
  const fr = overlay('fr')
  const es = overlay('es')

  it('translates every worklist key into both overlays', () => {
    expect(keys.length).toBeGreaterThan(9000)
    expect(keys.filter((key) => fr[key] === undefined)).toEqual([])
    expect(keys.filter((key) => es[key] === undefined)).toEqual([])
  })

  it('leaves English text only where it is a name, acronym or unit', () => {
    for (const [locale, table] of [
      ['fr', fr],
      ['es', es],
    ] as const) {
      const allowed = new Set<string>(sameAsEnglish[locale])
      const same = keys.filter((key) => table[key] === english[key] && !allowed.has(english[key]!))
      expect(same, `${locale} values equal to English`).toEqual([])
    }
  })

  it('keeps the placeholders of the English text', () => {
    const wrong: string[] = []
    for (const key of keys) {
      const source = placeholders(english[key]!)
      for (const [locale, table] of [
        ['fr', fr],
        ['es', es],
      ] as const) {
        const got = placeholders(table[key]!)
        const ok = hasPluralSuffix(english[key]!)
          ? got.every((p) => source.includes(p))
          : got.join() === source.join()
        if (!ok) wrong.push(`${locale} ${key}: ${got.join()} vs ${source.join()}`)
      }
    }
    expect(wrong).toEqual([])
  })

  it('formats every translation without an error that English does not have', () => {
    const failures: string[] = []
    const formats = (tag: string, text: string, messageNames: string[]) => {
      let error: string | null = null
      const translator = createTranslator({
        locale: tag as never, // the app config narrows Locale to en|fr|es; the BCP 47 tag is a valid locale
        messages: { Generated: { m: text } },
        onError: (e) => {
          error = e.message
        },
      })
      try {
        translator(
          'Generated.m' as never,
          Object.fromEntries(messageNames.map((n) => [n, '1'])) as never,
        )
      } catch (e) {
        error = (e as Error).message
      }
      return error
    }
    for (const [locale, tag, table] of [
      ['fr', 'fr-CA', fr],
      ['es', 'es-419', es],
    ] as const) {
      for (const key of keys) {
        const names = placeholders(english[key]!)
        if (formats('en', english[key]!, names) !== null) continue // ICU-hostile in English too
        const error = formats(tag, table[key]!, names)
        if (error !== null) failures.push(`${locale} ${key}: ${error.slice(0, 100)}`)
      }
    }
    expect(failures.slice(0, 20)).toEqual([])
  })

  it('spells the English text the Canadian way', () => {
    const hits = keys.filter(
      (key) =>
        !english[key]!.startsWith('flex ') &&
        terminology.en.some((term) => new RegExp(term).test(english[key]!)),
    )
    expect(hits).toEqual([])
  })

  it('uses none of the forbidden terms', () => {
    const hits: string[] = []
    for (const [locale, table] of [
      ['fr', fr],
      ['es', es],
    ] as const) {
      for (const term of terminology[locale]) {
        const pattern = new RegExp(term, term.startsWith('\\') ? '' : 'i')
        for (const key of keys)
          if (pattern.test(table[key]!) && !pattern.test(english[key]!))
            hits.push(`${locale} ${key}: ${term}`)
      }
    }
    expect(hits).toEqual([])
  })
})
