import { expect, it } from 'vitest'
import { slugify } from './_shared'

it('keeps accented words whole', () => {
  expect(slugify('Naïve résumé')).toBe('naive-resume')
  expect(slugify('Crème brûlée')).toBe('creme-brulee')
})
