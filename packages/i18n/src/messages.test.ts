import { describe, expect, it } from 'vitest'
import en from './messages/en.json'
import es from './messages/es.json'
import fr from './messages/fr.json'
import {
  createSystemTranslator,
  getAppMessages,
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
