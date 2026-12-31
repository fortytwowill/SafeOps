import { describe, expect, it } from 'vitest'
import { isFutureIssueDate } from './_issue-date'

// 2026-12-31 01:00 UTC: local today is 12-31 in UTC+14 but still 12-30 in UTC-12.
const NOW = new Date('2026-12-31T01:00:00Z')

describe('isFutureIssueDate', () => {
  it('rejects tomorrow on the user clock in a zone west of UTC', () => {
    expect(isFutureIssueDate('2026-12-31', 'Etc/GMT+12', NOW)).toBe(true)
  })

  it('accepts today on the user clock in a zone east of UTC', () => {
    expect(isFutureIssueDate('2026-12-31', 'Pacific/Kiritimati', NOW)).toBe(false)
    expect(isFutureIssueDate('2027-01-01', 'Pacific/Kiritimati', NOW)).toBe(true)
  })

  it('accepts a past date', () => {
    expect(isFutureIssueDate('2026-12-30', 'Etc/GMT+12', NOW)).toBe(false)
  })
})
