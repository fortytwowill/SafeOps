import { describe, expect, it } from 'vitest'
import { uniquePersonNameLookup } from './person-name-lookup'

describe('uniquePersonNameLookup', () => {
  it('keeps unique names and excludes names shared by multiple people', () => {
    expect(
      uniquePersonNameLookup([
        { id: '1', firstName: 'Jamie', lastName: 'Parker' },
        { id: '2', firstName: 'Jamie', lastName: 'Parker' },
        { id: '3', firstName: 'Riley', lastName: 'Chen' },
      ]),
    ).toEqual(new Map([['chen, riley', '3']]))
  })
})
