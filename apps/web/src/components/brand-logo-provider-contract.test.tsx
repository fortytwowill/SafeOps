import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { GeneratedValue } from '../i18n/generated'
import { BrandSplash } from './brand-logo'

describe('rendering without the i18n provider', () => {
  it('shows the brand splash under the product name', () => {
    expect(renderToStaticMarkup(createElement(BrandSplash))).toContain('aria-label="SafeOps"')
  })

  it('passes React nodes through without looking up translations', () => {
    const value = createElement('strong', null, 'node')
    expect(renderToStaticMarkup(createElement(GeneratedValue, { value }))).toBe(
      '<strong>node</strong>',
    )
  })
})
