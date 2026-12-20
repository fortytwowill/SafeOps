import { describe, expect, it } from 'vitest'
import { PRODUCT_NAME, UPSTREAM_PRODUCT_NAME, brandCopy } from './index'

describe('brandCopy', () => {
  it('replaces every upstream name and leaves other text alone', () => {
    expect(brandCopy('Welcome to BeaconHS. BeaconHS is here.')).toBe(
      `Welcome to ${PRODUCT_NAME}. ${PRODUCT_NAME} is here.`,
    )
    expect(brandCopy('Nothing to change')).toBe('Nothing to change')
  })

  it('renders the upstream name only when it is passed as a value', () => {
    expect(UPSTREAM_PRODUCT_NAME).toBe('BeaconHS')
    expect(brandCopy('Based on {value0}').replace('{value0}', UPSTREAM_PRODUCT_NAME)).toBe(
      'Based on BeaconHS',
    )
  })
})
