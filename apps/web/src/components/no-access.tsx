import { GeneratedText } from '@/i18n/generated'
import Link from 'next/link'
import { Lock } from 'lucide-react'
import { Button } from '@beaconhs/ui'
import { LogoMark } from './brand-logo'

/** A refused permission: the role does not allow it, so there is nothing to retry. */
export function NoAccess() {
  return (
    <main className="grid min-h-[60vh] place-items-center content-center gap-5 px-4 py-12">
      <LogoMark className="h-10 w-10" />
      <section className="w-full max-w-lg rounded-xl border border-slate-200 bg-white p-6 text-center shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <span className="mx-auto grid h-12 w-12 place-items-center rounded-full bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300">
          <Lock aria-hidden="true" size={24} />
        </span>
        <h1 className="mt-4 text-xl font-semibold text-slate-950 dark:text-white">
          <GeneratedText id="m_1154dd22bbecbf" />
        </h1>
        <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">
          <GeneratedText id="m_03dcd1ab7fc590" />
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          <Button asChild>
            <Link href="/dashboard">
              <GeneratedText id="m_132d746a8ad9a0" />
            </Link>
          </Button>
        </div>
      </section>
    </main>
  )
}
