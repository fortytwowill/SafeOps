import { expect, it } from 'vitest'
import { mergeRecipientAddresses } from './recipient-addresses'

it('merges group addresses without repeating one that differs only in case', () => {
  expect(mergeRecipientAddresses('Ann@x.test, bob@x.test', ['ann@X.test', 'cy@x.test'])).toBe(
    'Ann@x.test, bob@x.test, cy@x.test',
  )
})
