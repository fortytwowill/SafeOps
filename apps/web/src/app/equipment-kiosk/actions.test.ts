import { describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))

const guard = vi.hoisted(() => vi.fn())

vi.mock('@/lib/public-pin-rate-limit', () => ({
  guardPublicPinRateLimit: guard,
  acceptPublicPin: vi.fn(),
}))

import { unlockEquipmentKiosk } from './actions'

const TENANT_ID = '00000000-0000-4000-8000-000000000001'

describe('unlockEquipmentKiosk rate limiting', () => {
  it('forwards the stable code and wait time from the PIN limiter', async () => {
    guard.mockResolvedValueOnce({
      ok: false,
      code: 'rate-limited',
      retryAfterSeconds: 42,
      error: 'Too many PIN attempts. Try again in 42 seconds.',
    })

    const result = await unlockEquipmentKiosk({ tenantId: TENANT_ID, pin: '1234' })

    expect(result).toEqual({
      ok: false,
      code: 'rate-limited',
      retryAfterSeconds: 42,
      error: 'Too many PIN attempts. Try again in 42 seconds.',
    })
  })
})
