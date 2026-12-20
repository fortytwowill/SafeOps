'use client'

import { useState } from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { Code2, Settings2 } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { Popover } from '@beaconhs/ui'
import { GeneratedValue, useGeneratedValueTranslations } from '@/i18n/generated'
import { ThemeToggle } from './theme-toggle'

// Signed-out pages sit outside the app shell, so they get their own entry point for the
// display preferences. S8 adds the language select here.
const PUBLIC_PREFIXES = [
  '/login',
  '/forgot-password',
  '/reset-password',
  '/invite',
  '/verify',
  '/auth/continue',
  '/source',
]

export function PublicPreferences() {
  const pathname = usePathname()
  const [open, setOpen] = useState(false)
  const t = useTranslations('Shell')
  const tGeneratedValue = useGeneratedValueTranslations()
  if (!PUBLIC_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`))) return null

  const label = tGeneratedValue(t('publicPreferences'))
  return (
    <div className="fixed top-3 right-3 z-40">
      <Popover
        open={open}
        onOpenChange={setOpen}
        ariaLabel={label}
        trigger={
          <button
            type="button"
            aria-label={label}
            onClick={() => setOpen((o) => !o)}
            className="grid h-10 w-10 place-items-center rounded-full border border-slate-200 bg-white text-slate-600 shadow-sm hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            <Settings2 size={18} />
          </button>
        }
        className="w-64 p-3"
      >
        <div className="mb-1.5 text-xs font-medium text-slate-500 dark:text-slate-400">
          <GeneratedValue value={t('theme')} />
        </div>
        <ThemeToggle />
        <Link
          href="/source"
          onClick={() => setOpen(false)}
          className="mt-3 flex items-center gap-2 rounded-md px-1 py-1.5 text-sm text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800"
        >
          <Code2 size={15} className="text-slate-500 dark:text-slate-400" />
          <GeneratedValue value={t('sourceAndLicence')} />
        </Link>
      </Popover>
    </div>
  )
}
