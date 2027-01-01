import { expect, it } from 'vitest'
import { isValidCron } from './reminder-schedule'

it('range-checks the start of a step the way the worker parses it', () => {
  expect(isValidCron('99/5 * * * *')).toBe(false)
  expect(isValidCron('0 */0 * * *')).toBe(false)
  expect(isValidCron('5/15 9 * * 1')).toBe(true)
  expect(isValidCron('*/10 * * * *')).toBe(true)
})
