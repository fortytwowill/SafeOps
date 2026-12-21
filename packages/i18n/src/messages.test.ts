import { describe, expect, it } from 'vitest'
import en from './messages/en.json'
import es from './messages/es.json'
import fr from './messages/fr.json'
import safeopsEn from './messages/safeops/en.json'
import safeopsEs from './messages/safeops/es.json'
import safeopsFr from './messages/safeops/fr.json'
import {
  createCatalogTranslator,
  createSystemTranslator,
  getAppMessages,
  localized,
  renderSystemCopy,
  responseLanguageDirective,
  systemMessageKey,
  translateSystemCopy,
} from './messages'

function leafPaths(value: unknown, prefix = ''): string[] {
  if (typeof value === 'string') return [prefix]
  if (!value || typeof value !== 'object' || Array.isArray(value)) return []
  return Object.entries(value).flatMap(([key, child]) =>
    leafPaths(child, prefix ? `${prefix}.${key}` : key),
  )
}

function placeholders(value: string): string[] {
  return [...value.matchAll(/\{value\d+\}/g)].map(([token]) => token).sort()
}

describe('application message catalogs', () => {
  it('keeps every locale structurally complete', () => {
    const english = leafPaths(en).sort()
    expect(leafPaths(fr).sort()).toEqual(english)
    expect(leafPaths(es).sort()).toEqual(english)
  })

  it('preserves generated-message placeholders in every locale', () => {
    for (const [key, english] of Object.entries(en.Generated)) {
      expect(placeholders(fr.Generated[key as keyof typeof fr.Generated])).toEqual(
        placeholders(english),
      )
      expect(placeholders(es.Generated[key as keyof typeof es.Generated])).toEqual(
        placeholders(english),
      )
    }
  })

  it('contains no translation-pipeline token artifacts', () => {
    for (const catalog of [fr.Generated, es.Generated]) {
      expect(Object.values(catalog).filter((value) => /XQPHTOKEN|PHQXZ|ZX PH/.test(value))).toEqual(
        [],
      )
    }
  })

  it('preserves the BeaconHS brand name in every locale', () => {
    for (const catalog of [en, fr, es]) {
      expect(catalog.Generated.m_1721f79d9a7f66).toBe('BeaconHS')
    }
  })

  it('translates known system copy and leaves tenant-authored copy intact', () => {
    expect(translateSystemCopy('fr', 'No data.')).not.toBe('No data.')
    expect(createSystemTranslator('es')('No data.')).not.toBe('No data.')
    expect(translateSystemCopy('fr', 'North Yard')).toBe('North Yard')
    expect(systemMessageKey('No data.')).toMatch(/^m_[a-f0-9]{14}$/)
  })
})

describe('merged catalogue', () => {
  it('returns the same object for a locale on every call', () => {
    expect(getAppMessages('fr')).toBe(getAppMessages('fr'))
  })

  it('keeps every SafeOps overlay namespace except Generated structurally complete', () => {
    const namespaces = Object.keys(safeopsEn).filter((key) => key !== 'Generated')
    for (const namespace of namespaces) {
      const english = leafPaths(safeopsEn[namespace as keyof typeof safeopsEn]).sort()
      expect(leafPaths(safeopsFr[namespace as keyof typeof safeopsFr]).sort()).toEqual(english)
      expect(leafPaths(safeopsEs[namespace as keyof typeof safeopsEs]).sort()).toEqual(english)
    }
  })

  it('lets the SafeOps overlay win over the upstream catalogue and keeps upstream keys', () => {
    expect(fr.Languages.fr).toBe('Français')
    expect(getAppMessages('fr').Languages.fr).toBe('Français (Canada)')
    expect(getAppMessages('es').Languages.es).toBe('Español (Latinoamérica)')
    expect(getAppMessages('fr').Languages.en).toBe(fr.Languages.en)
  })

  it('renders the product under the SafeOps name in every locale', () => {
    for (const locale of ['en', 'fr', 'es'] as const) {
      expect(getAppMessages(locale).Generated.m_1721f79d9a7f66).toBe('SafeOps')
    }
  })
})

describe('stored and shipped copy helpers', () => {
  it('renders a nested copy value in each reader language', () => {
    const copy = { source: 'Status: {value0}', values: { value0: { copy: 'Open' } } }
    expect(renderSystemCopy('en', copy)).toBe('Status: Open')
    expect(renderSystemCopy('fr', copy)).not.toBe('Status: Open')
    expect(renderSystemCopy('fr', copy)).toContain(translateSystemCopy('fr', 'Open'))
  })

  it('translates over a map the caller holds, with the English fallback', () => {
    const key = systemMessageKey('No data.')
    const t = createCatalogTranslator({ [key]: 'Aucune donnée.' })
    expect(t('No data.')).toBe('Aucune donnée.')
    expect(t('Not in the map')).toBe('Not in the map')
  })

  it('builds { en, fr, es } from the catalogues and throws on a missing translation', () => {
    expect(localized('No data.')).toEqual({
      en: 'No data.',
      fr: translateSystemCopy('fr', 'No data.'),
      es: translateSystemCopy('es', 'No data.'),
    })
    expect(() => localized('A sentence nobody translated')).toThrow('No fr translation')
  })

  it('names the reply language for each locale', () => {
    expect(responseLanguageDirective('fr')).toContain('Canadian French')
    expect(responseLanguageDirective('es')).toContain('Latin American Spanish')
    expect(responseLanguageDirective('en')).toMatch(/^Respond in English\./)
  })
})
