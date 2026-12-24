import { describe, expect, it } from 'vitest'
import { hashKioskPin, normalizeKioskPin, parseNewKioskPin, verifyKioskPin } from './kiosk-pin'

describe('kiosk PINs', () => {
  it('requires six to twelve digits for a new PIN', () => {
    expect(parseNewKioskPin(' 482173 ')).toBe('482173')
    expect(parseNewKioskPin('123456789012')).toBe('123456789012')
    for (const refused of ['4821', '48217', '1234567890123', '48217a', '', null])
      expect(parseNewKioskPin(refused)).toBeNull()
  })

  it('still accepts a shorter PIN that was set earlier', async () => {
    const entered = normalizeKioskPin('4821')
    expect(entered).toBe('4821')
    expect(await verifyKioskPin(await hashKioskPin('4821'), entered!)).toBe(true)
  })
})
