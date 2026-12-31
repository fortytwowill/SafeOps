'use client'

import { useId, useState, useTransition } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { LOCALE_OPTIONS } from '@beaconhs/i18n'
import { cn, Select } from '@beaconhs/ui'
import { setMyLanguage } from '@/app/(app)/account/actions'
import { GeneratedValue, useGeneratedValueTranslations } from '@/i18n/generated'

// Signed-in language switch: a select in the app header, buttons in the phone account menu.
// Both save the same per-user override as the account page. The tenant decides which
// languages are enabled; with fewer than two there is nothing to pick, so nothing renders.
type Props = {
  enabledLocales: readonly string[]
  canChange: boolean
}

function useMyLanguage(enabledLocales: readonly string[]) {
  const locale = useLocale()
  const t = useTranslations('Account')
  const tGeneratedValue = useGeneratedValueTranslations()
  const [pending, startTransition] = useTransition()
  const [error, setError] = useState<string | null>(null)
  return {
    locale,
    label: tGeneratedValue(t('language')),
    options: LOCALE_OPTIONS.filter((option) => enabledLocales.includes(option.value)),
    pending,
    error,
    choose: (value: string) =>
      startTransition(async () => {
        const result = await setMyLanguage(value)
        setError(result.error ?? null)
      }),
  }
}

export function HeaderLanguagePicker({ enabledLocales, canChange }: Props) {
  const { locale, label, options, pending, error, choose } = useMyLanguage(enabledLocales)
  if (options.length < 2) return null
  return (
    <>
      <Select
        aria-label={label}
        title={error ?? undefined}
        aria-invalid={error !== null}
        value={locale}
        disabled={!canChange || pending}
        onChange={(event) => choose(event.target.value)}
        className="h-8 w-auto py-0 pl-2.5 text-sm"
      >
        <GeneratedValue
          value={options.map((option) => (
            <option key={option.value} value={option.value} lang={option.value}>
              {option.nativeLabel}
            </option>
          ))}
        />
      </Select>
      <GeneratedValue
        value={
          error ? (
            <span role="alert" className="sr-only">
              <GeneratedValue value={error} />
            </span>
          ) : null
        }
      />
    </>
  )
}

// Buttons, not a Select: the account menu is a Popover that closes on any click outside
// its own DOM, and the Select's phone sheet is portalled outside it.
export function MenuLanguagePicker({ enabledLocales, canChange }: Props) {
  const { locale, label, options, pending, error, choose } = useMyLanguage(enabledLocales)
  const errorId = useId()
  if (options.length < 2) return null
  return (
    <div className="mt-3">
      <div className="mb-1.5 text-xs font-medium text-slate-500 dark:text-slate-400">
        <GeneratedValue value={label} />
      </div>
      <div
        role="group"
        aria-label={label}
        aria-invalid={error !== null}
        aria-describedby={error ? errorId : undefined}
        className="flex items-center gap-0.5 rounded-lg border border-slate-200 bg-slate-50 p-0.5 dark:border-slate-700 dark:bg-slate-800/60"
      >
        <GeneratedValue
          value={options.map((option) => (
            <button
              key={option.value}
              type="button"
              aria-pressed={option.value === locale}
              lang={option.value}
              disabled={!canChange || pending}
              onClick={() => {
                if (option.value !== locale) choose(option.value)
              }}
              className={cn(
                'inline-flex h-7 flex-1 items-center justify-center rounded-md px-1 text-xs transition-colors disabled:opacity-60',
                option.value === locale
                  ? 'bg-white text-teal-700 shadow-sm dark:bg-slate-700 dark:text-teal-300'
                  : 'text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200',
              )}
            >
              {option.nativeLabel}
            </button>
          ))}
        />
      </div>
      <GeneratedValue
        value={
          error ? (
            <p id={errorId} role="alert" className="mt-1 text-xs text-red-600 dark:text-red-400">
              <GeneratedValue value={error} />
            </p>
          ) : null
        }
      />
    </div>
  )
}
