import { getTranslations } from 'next-intl/server'
import {
  LICENSE_SPDX,
  MODIFIED_SINCE,
  PRODUCT_NAME,
  SOURCE_URL,
  UPSTREAM_PRODUCT_NAME,
  UPSTREAM_SOURCE_URL,
} from '@beaconhs/safeops-brand'
import { Logo } from '@/components/brand-logo'
import { appVersion } from '@/lib/app-version'

// AGPL-3.0 section 13: users of the running service can find the source of the version they use.
// Public on purpose; it names no tenant and reads no data.

export async function generateMetadata() {
  const t = await getTranslations('Source')
  return { title: t('title') }
}

export default async function SourcePage() {
  const t = await getTranslations('Source')
  const version = appVersion()
  // The full commit when this build knows it; otherwise the default branch.
  const ref = /^[0-9a-f]{40}$/.test(version) ? version : null
  const sourceUrl = ref ? `${SOURCE_URL}/tree/${ref}` : SOURCE_URL
  const fileUrl = (name: string) => `${SOURCE_URL}/blob/${ref ?? 'main'}/${name}`
  // The upstream name is passed as a value so the brand seam does not rewrite it.
  const values = {
    product: PRODUCT_NAME,
    upstream: UPSTREAM_PRODUCT_NAME,
    date: MODIFIED_SINCE,
    licence: LICENSE_SPDX,
  }
  const linkClass = 'font-medium text-teal-700 underline dark:text-teal-300'
  return (
    <main className="grid min-h-screen place-items-center px-4">
      <div className="w-full max-w-lg space-y-6">
        <div className="text-center">
          <Logo className="mx-auto h-12 w-auto" />
        </div>
        <h1 className="text-center text-xl font-semibold text-slate-900 dark:text-slate-100">
          {t('title')}
        </h1>
        <p className="text-sm text-slate-700 dark:text-slate-300">{t('modified', values)}</p>
        <p className="text-sm text-slate-700 dark:text-slate-300">{t('licence', values)}</p>
        <ul className="space-y-2 text-sm">
          <li>
            <a className={linkClass} href={sourceUrl}>
              {t('sourceLink')}
            </a>
            {ref ? <code className="ml-2 text-xs text-slate-500">{ref.slice(0, 12)}</code> : null}
          </li>
          <li>
            <a className={linkClass} href={fileUrl('LICENSE')}>
              {t('licenceLink')}
            </a>
          </li>
          <li>
            <a className={linkClass} href={fileUrl('NOTICE')}>
              {t('noticeLink')}
            </a>
          </li>
          <li>
            <a className={linkClass} href={UPSTREAM_SOURCE_URL}>
              {t('upstreamLink', values)}
            </a>
          </li>
        </ul>
      </div>
    </main>
  )
}
