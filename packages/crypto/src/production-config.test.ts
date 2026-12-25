import { afterEach, describe, expect, it, vi } from 'vitest'

const originalEnv = { ...process.env }

afterEach(() => {
  process.env = { ...originalEnv }
  vi.resetModules()
})

describe('production secret configuration', () => {
  it('rejects missing and weak secret-sealing keys', async () => {
    process.env.NODE_ENV = 'production'
    delete process.env.BETTER_AUTH_SECRET
    let crypto = await import('./index')

    expect(() => crypto.sealSecret('value')).toThrow(
      '[crypto] DATA_ENCRYPTION_KEY or BETTER_AUTH_SECRET must contain at least 32 characters in production',
    )

    vi.resetModules()
    process.env.BETTER_AUTH_SECRET = 'too-short'
    crypto = await import('./index')
    expect(() => crypto.sealSecret('value')).toThrow(
      '[crypto] DATA_ENCRYPTION_KEY or BETTER_AUTH_SECRET must contain at least 32 characters in production',
    )
  })

  it('keeps sealed values readable when the auth secret rotates', async () => {
    process.env.NODE_ENV = 'production'
    process.env.BETTER_AUTH_SECRET = 'a'.repeat(32)
    delete process.env.DATA_ENCRYPTION_KEY
    let crypto = await import('./index')
    const sealed = crypto.sealSecret('value')

    // The new key starts equal to the auth secret; only then may that rotate.
    vi.resetModules()
    process.env.DATA_ENCRYPTION_KEY = 'a'.repeat(32)
    process.env.BETTER_AUTH_SECRET = 'b'.repeat(32)
    crypto = await import('./index')
    expect(crypto.unsealSecret(sealed)).toBe('value')

    // An empty variable (compose passes unset ones that way) falls back.
    vi.resetModules()
    process.env.DATA_ENCRYPTION_KEY = ''
    process.env.BETTER_AUTH_SECRET = 'a'.repeat(32)
    crypto = await import('./index')
    expect(crypto.unsealSecret(sealed)).toBe('value')
  })
})
