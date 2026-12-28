import { describe, expect, it } from 'vitest'
import { cleanEscalation } from './_escalation'

const allowed = new Set(['manager', 'lead'])

describe('escalation ladder', () => {
  it('joins steps on the same day and drops roles the tenant does not have', () => {
    expect(
      cleanEscalation(
        [
          { afterDays: 7, roleKeys: ['lead', 'unknown'] },
          { afterDays: 3, roleKeys: ['manager'] },
          { afterDays: 3.2, roleKeys: ['lead', 'manager'] },
          { afterDays: 5, roleKeys: ['unknown'] },
        ],
        allowed,
      ),
    ).toEqual([
      { afterDays: 3, roleKeys: ['manager', 'lead'] },
      { afterDays: 7, roleKeys: ['lead'] },
    ])
  })

  it('refuses more than ten different days', () => {
    const steps = (count: number) =>
      Array.from({ length: count }, (_, i) => ({ afterDays: i + 1, roleKeys: ['manager'] }))
    expect(cleanEscalation(steps(10), allowed)).toHaveLength(10)
    expect(() => cleanEscalation(steps(11), allowed)).toThrow('no more than ten')
  })
})
