import { beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  ctx: null as { locale: string; timezone: string } | null,
  cookie: undefined as string | undefined,
  acceptLanguage: null as string | null,
}))

vi.mock('next-intl/server', () => ({ getRequestConfig: (config: unknown) => config }))
vi.mock('@/lib/auth', () => ({ getRequestContext: async () => state.ctx }))
vi.mock('next/headers', () => ({
  headers: async () => ({ get: () => state.acceptLanguage }),
  cookies: async () => ({
    get: (name: string) =>
      name === 'safeops-locale' && state.cookie ? { value: state.cookie } : undefined,
  }),
}))

import requestConfig from './request'

type Config = {
  locale: string
  timeZone: string
  onError: (error: Error) => void
  getMessageFallback: (info: { namespace?: string; key: string }) => string
}
const resolve = () => (requestConfig as unknown as () => Promise<Config>)()

beforeEach(() => {
  state.ctx = null
  state.cookie = undefined
  state.acceptLanguage = null
})

describe('request locale', () => {
  it('prefers the signed-in session, then the public cookie, then Accept-Language', async () => {
    state.ctx = { locale: 'es', timezone: 'America/Toronto' }
    state.cookie = 'fr'
    state.acceptLanguage = 'en'
    expect((await resolve()).locale).toBe('es')

    state.ctx = null
    expect((await resolve()).locale).toBe('fr')

    state.cookie = 'xx'
    state.acceptLanguage = 'es-MX'
    expect((await resolve()).locale).toBe('es')
  })
})

describe('missing messages', () => {
  it('throws outside production so a missing key fails a test', async () => {
    const config = await resolve()
    expect(() => config.onError(new Error('MISSING_MESSAGE: Shell.nope'))).toThrow(
      'MISSING_MESSAGE',
    )
  })

  it('logs instead of throwing in production', async () => {
    vi.stubEnv('NODE_ENV', 'production')
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const config = await resolve()
      expect(() => config.onError(new Error('MISSING_MESSAGE: Shell.nope'))).not.toThrow()
      expect(log).toHaveBeenCalledWith('[i18n]', 'MISSING_MESSAGE: Shell.nope')
    } finally {
      log.mockRestore()
      vi.unstubAllEnvs()
    }
  })

  it('falls back to the English catalogue value, or the key path when English has none', async () => {
    const config = await resolve()
    expect(config.getMessageFallback({ namespace: 'Languages', key: 'fr' })).toBe('French (Canada)')
    expect(config.getMessageFallback({ namespace: 'Shell', key: 'doesNotExist' })).toBe(
      'Shell.doesNotExist',
    )
  })
})
