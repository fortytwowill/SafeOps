import { describe, expect, it } from 'vitest'
import { parseExpression, serializeExpression } from './expr-parser'

const opts = { resolveColumn: () => null }

describe('expression literals and date functions', () => {
  it.each(['true', 'false', 'null', 'current_date()'])('round-trips %s', (source) => {
    const parsed = parseExpression(source, opts)
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    expect(
      parseExpression(serializeExpression(parsed.expr, { labelForField: (key) => key }), opts),
    ).toEqual(parsed)
  })
})
