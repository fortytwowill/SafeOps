import { describe, expect, it } from 'vitest'
import { autoColumnPercents } from './column-widths'

describe('autoColumnPercents on hostile headings', () => {
  it('measures a heading full of unmatched < in linear time', () => {
    const header = '<'.repeat(200_000)
    const started = Date.now()
    const percents = autoColumnPercents([
      { header, cells: [] },
      { header: 'Name', cells: [] },
    ])
    expect(Date.now() - started).toBeLessThan(1_000)
    expect(percents).toHaveLength(2)
  })
})
