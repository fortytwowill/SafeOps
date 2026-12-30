import { describe, expect, it } from 'vitest'
import type { VizChartSpec } from '@beaconhs/analytics'
import { chartRows, chartSlices } from './viz-chart.client'

const bar: VizChartSpec = {
  kind: 'cartesian',
  cartesianType: 'bar',
  xLabels: ['open', 'closed'],
  series: [{ name: 'Avg. count', data: [3, null], pointColors: ['#111111', null] }],
}

describe('chart data', () => {
  it('keys series by position and fills missing category colours from the palette', () => {
    expect(chartRows(bar)).toEqual([
      { x: 'open', s0: 3, color: '#111111' },
      { x: 'closed', s0: null, color: '#2dd4bf' },
    ])
  })

  it('does not colour the points of a line chart', () => {
    expect(chartRows({ ...bar, cartesianType: 'line' })[0]).toEqual({ x: 'open', s0: 3 })
  })

  it('counts a missing slice value as zero', () => {
    expect(chartSlices({ ...bar, kind: 'pie' }).map((s) => s.value)).toEqual([3, 0])
  })
})
