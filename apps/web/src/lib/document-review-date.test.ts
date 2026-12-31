import { describe, expect, it } from 'vitest'
import { resolveDocumentNextReviewOn } from './document-review-date'

describe('resolveDocumentNextReviewOn', () => {
  it('uses a submitted date, or computes the date in the tenant timezone', () => {
    const reviewedAt = new Date('2026-01-15T15:00:00.000Z')
    expect(resolveDocumentNextReviewOn('2026-04-20', 6, reviewedAt, 'America/Toronto')).toBe(
      '2026-04-20',
    )
    expect(resolveDocumentNextReviewOn(null, 1, reviewedAt, 'America/Toronto')).toBe('2026-02-15')
  })

  it('clamps month-end dates in the tenant timezone', () => {
    expect(
      resolveDocumentNextReviewOn(null, 6, new Date('2026-08-31T23:30:00.000Z'), 'America/Toronto'),
    ).toBe('2027-02-28')
    expect(resolveDocumentNextReviewOn(null, 6, new Date('2023-08-31T12:00:00Z'), 'UTC')).toBe(
      '2024-02-29',
    )
  })

  it('leaves the next review date empty when no interval is configured', () => {
    expect(resolveDocumentNextReviewOn(null, null, new Date('2026-01-15T12:00:00Z'), 'UTC')).toBe(
      null,
    )
  })
})
