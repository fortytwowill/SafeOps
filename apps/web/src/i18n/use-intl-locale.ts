import { useLocale } from 'next-intl'
import { INTL_LOCALE, type AppLocale } from '@beaconhs/i18n'

/** The BCP 47 tag (`en`, `fr-CA`, `es-419`) to hand to `Intl` and `toLocale*String`. Works in client components and in non-async server components (no `use client`: next-intl's `useLocale` supports both). */
export function useIntlLocale(): (typeof INTL_LOCALE)[AppLocale] {
  return INTL_LOCALE[useLocale() as AppLocale]
}
