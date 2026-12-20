import { describe, expect, it } from 'vitest'
import { csvColumns } from './export-columns'

describe('csvColumns', () => {
  it('translates headers while keeping the English-derived selection keys', () => {
    const columns = csvColumns(['Last name', 'Email'], 'fr')
    expect(columns.map((column) => column.header)).toEqual(['Nom de famille', 'Courriel'])
    expect(columns.map((column) => column.key)).toEqual(['last_name', 'email'])
  })

  it('uses the requesting locale', () => {
    expect(csvColumns(['Status'], 'es')[0]?.header).toBe('Estado')
    expect(csvColumns(['Status'], 'en')[0]?.header).toBe('Status')
  })
})
