'use server'

import { cookies } from 'next/headers'
import { revalidatePath } from 'next/cache'
import { PUBLIC_LOCALE_COOKIE, parseAppLocale } from '@beaconhs/i18n'

export async function setPublicLocale(value: string): Promise<void> {
  const locale = parseAppLocale(value)
  if (!locale) return
  const cookieStore = await cookies()
  cookieStore.set(PUBLIC_LOCALE_COOKIE, locale, {
    path: '/',
    maxAge: 60 * 60 * 24 * 365,
    sameSite: 'lax',
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
  })
  revalidatePath('/', 'layout')
}
