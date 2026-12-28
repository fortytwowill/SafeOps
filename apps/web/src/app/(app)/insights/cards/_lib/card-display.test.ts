import { expect, it } from 'vitest'
import { VIZ_DEFS, defaultSettings } from '@beaconhs/analytics'
import { BUILTIN_QUERIES } from '../../_widgets'
import { AI_CARD_PROMPT_MAX_LENGTH, parseCardDisplay } from './card-display'

it('accepts every display the app itself produces', () => {
  for (const { vizType, vizSettings } of Object.values(BUILTIN_QUERIES)) {
    expect(parseCardDisplay({ vizType, vizSettings })).toMatchObject({
      vizType,
      vizSettings: vizSettings ?? {},
    })
  }
  for (const vizType of Object.keys(VIZ_DEFS)) {
    const vizSettings = defaultSettings(vizType, { shape: 'rows', columns: [] } as never)
    const stored = JSON.parse(JSON.stringify(vizSettings))
    expect(parseCardDisplay({ vizType, vizSettings: stored })?.vizSettings).toEqual(stored)
  }
  const config = { kind: 'ai', prompt: 'Find trends', output: 'bullets' }
  expect(parseCardDisplay({ kind: 'ai', vizType: 'table', config })?.config).toEqual(config)
})

it('refuses unknown shapes and oversized values', () => {
  const card = { vizType: 'table' }
  for (const bad of [
    { vizType: 'nope' },
    { ...card, kind: 'nope' },
    { ...card, vizSettings: { conditionalFormats: 'rules' } },
    {
      ...card,
      vizSettings: { conditionalFormats: [{ type: 'discrete', column: 'a', map: null }] },
    },
    { ...card, vizSettings: { suffix: { a: 1 } } },
    { ...card, vizSettings: { suffix: 'x'.repeat(20_000) } },
    {
      ...card,
      config: { kind: 'ai', prompt: 'x'.repeat(AI_CARD_PROMPT_MAX_LENGTH + 1), output: 'bullets' },
    },
  ]) {
    expect(parseCardDisplay(bad)).toBeNull()
  }
})
