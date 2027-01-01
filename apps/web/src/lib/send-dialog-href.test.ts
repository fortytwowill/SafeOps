import { describe, expect, it } from 'vitest'
import { closeDialogHref } from './send-dialog-href'

describe('closeDialogHref', () => {
  it('drops only the send flag and keeps other params', () => {
    expect(closeDialogHref('/documents/d1', '?send=1&tab=files')).toBe('/documents/d1?tab=files')
  })
  it('returns the bare path when nothing else is left', () => {
    expect(closeDialogHref('/documents/d1', '?send=1')).toBe('/documents/d1')
  })
})
