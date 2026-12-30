import { describe, expect, it } from 'vitest'
import { buildChartSpec } from './chart-spec'

const result = {
  columns: [
    { key: 'site', label: 'Site', role: 'dimension' as const },
    { key: 'n', label: 'Count', role: 'measure' as const },
    { key: 'open', label: 'Open', role: 'measure' as const },
  ],
  rows: [{ site: 'North', n: 3, open: 1 }],
} as unknown as Parameters<typeof buildChartSpec>[0]

describe('buildChartSpec series types', () => {
  const types = (viz: string) => buildChartSpec(result, viz)!.series.map((s) => s.type)

  it('draws area series as lines, not bars', () => {
    expect(types('area')).toEqual(['line', 'line'])
    expect(buildChartSpec(result, 'area')!.series[0]!.areaStyle).toBe(true)
  })

  it('keeps bar, row, line and combo types', () => {
    expect(types('bar')).toEqual(['bar', 'bar'])
    expect(types('row')).toEqual(['bar', 'bar'])
    expect(types('line')).toEqual(['line', 'line'])
    expect(types('combo')).toEqual(['bar', 'line'])
  })
})
