import { cookies, headers } from 'next/headers'
import { getRequestConfig } from 'next-intl/server'
import { localeFromAcceptLanguage, parseAppLocale } from '@beaconhs/i18n'
import { getRequestContext } from '@/lib/auth'
import { getMessagesForLocale } from './messages'
import { PUBLIC_LOCALE_COOKIE } from './public-locale-cookie'

type Messages = ReturnType<typeof getMessagesForLocale>

/** Dotted lookup into the catalogue; the English value is what a missing key falls back to. */
function lookup(messages: unknown, path: string): string | undefined {
  let value: unknown = messages
  for (const part of path.split('.')) {
    if (typeof value !== 'object' || value === null) return undefined
    value = (value as Record<string, unknown>)[part]
  }
  return typeof value === 'string' ? value : undefined
}

export default getRequestConfig(async () => {
  const ctx = await getRequestContext()
  const [headerStore, cookieStore] = await Promise.all([headers(), cookies()])
  // Signed-in session, then the public choice, then the browser's Accept-Language.
  const locale =
    ctx?.locale ??
    parseAppLocale(cookieStore.get(PUBLIC_LOCALE_COOKIE)?.value) ??
    localeFromAcceptLanguage(headerStore.get('accept-language'))
  const messages: Messages = getMessagesForLocale(locale)
  const english = getMessagesForLocale('en')

  return {
    locale,
    messages,
    timeZone: ctx?.timezone ?? 'America/Toronto',
    // A missing key must be seen: it throws outside production (tests, dev) and is logged in production.
    onError(error) {
      if (process.env.NODE_ENV !== 'production') throw error
      console.error('[i18n]', error.message)
    },
    getMessageFallback({ namespace, key }) {
      const path = [namespace, key].filter(Boolean).join('.')
      return lookup(english, path) ?? path
    },
  }
})
