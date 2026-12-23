'use client'

import { useCallback, useEffect, useState } from 'react'
import { usePathname } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { Bug } from 'lucide-react'
import { BugReportDialog } from './bug-report-dialog'
import { useMobileNav } from './mobile-nav'

// The drawer row unmounts when the drawer closes, so the dialog lives in the
// always-mounted footer and both entry points open it through this event.
const OPEN_EVENT = 'safeops:report-bug'

function BugReportTrigger({ className }: { className: string }) {
  const t = useTranslations('BugReport')
  const { setOpen } = useMobileNav()
  return (
    <button
      type="button"
      className={className}
      onClick={() => {
        setOpen(false)
        window.dispatchEvent(new Event(OPEN_EVENT))
      }}
    >
      <Bug size={14} aria-hidden />
      {t('reportBug')}
    </button>
  )
}

export function BugReportFooter() {
  const pathname = usePathname() ?? '/'
  const [open, setOpen] = useState(false)
  const close = useCallback(() => setOpen(false), [])

  useEffect(() => {
    const show = () => setOpen(true)
    window.addEventListener(OPEN_EVENT, show)
    return () => window.removeEventListener(OPEN_EVENT, show)
  }, [])

  return (
    <>
      <footer className="hidden shrink-0 items-center justify-center border-t border-slate-200 bg-white px-4 py-1 lg:flex dark:border-slate-800 dark:bg-slate-900 print:hidden">
        <BugReportTrigger className="inline-flex items-center gap-1.5 rounded px-2 py-0.5 text-xs text-slate-500 hover:text-slate-800 hover:underline focus-visible:ring-2 focus-visible:ring-teal-500/40 focus-visible:outline-none dark:text-slate-400 dark:hover:text-slate-100" />
      </footer>
      {open ? <BugReportDialog pathname={pathname} onClose={close} /> : null}
    </>
  )
}

export function BugReportMenuItem() {
  return (
    <div className="border-t border-slate-200 p-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] dark:border-slate-800">
      <BugReportTrigger className="flex min-h-11 w-full items-center gap-2.5 rounded-md px-3 text-sm text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-slate-100" />
    </div>
  )
}
