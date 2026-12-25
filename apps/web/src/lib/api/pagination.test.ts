import { describe, expect, it, vi } from 'vitest'
import { MAX_OFFSET, parseOffset } from './pagination'

vi.mock('server-only', () => ({}))

const offset = (value: string) => parseOffset(new URLSearchParams({ offset: value }))

describe('API paging', () => {
  it('refuses an offset past the bound', () => {
    expect(offset(String(MAX_OFFSET))).toBe(MAX_OFFSET)
    expect(() => offset(String(MAX_OFFSET + 1))).toThrow('offset must be at most 100000')
    expect(offset('-5')).toBe(0)
    expect(offset('not a number')).toBe(0)
  })

  it('documents the bound on every offset parameter', async () => {
    const { buildOpenApiDocument } = await import('./openapi')
    const offsets = JSON.stringify(buildOpenApiDocument('https://example.test')).match(
      /"name":"offset","in":"query","schema":\{[^}]*\}/g,
    )!
    expect(offsets.length).toBeGreaterThan(0)
    for (const parameter of offsets) expect(parameter).toContain(`"maximum":${MAX_OFFSET}`)
  })
})
