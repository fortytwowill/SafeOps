import { describe, expect, it } from 'vitest'
import { canLoadScrollPage } from './_inbox-scroll-gate'

const ALL = JSON.stringify({ kind: 'all' })
const CAT = JSON.stringify({ kind: 'category', category: 'safety' })

describe('canLoadScrollPage', () => {
  it('allows a page when the list and the latest request are both this filter', () => {
    expect(canLoadScrollPage(ALL, ALL, ALL)).toBe(true)
  })

  it('blocks a scroll page while a new filter loads page 1', () => {
    // Switched to CAT: page 1 for CAT is in flight, the rows on screen are still ALL.
    expect(canLoadScrollPage(ALL, CAT, CAT)).toBe(false)
    // An observer still holding the old ALL closure must not fetch either.
    expect(canLoadScrollPage(ALL, CAT, ALL)).toBe(false)
  })

  it('blocks a stale ALL page once CAT page 1 has landed', () => {
    expect(canLoadScrollPage(CAT, CAT, ALL)).toBe(false)
  })
})
