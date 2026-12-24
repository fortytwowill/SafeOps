'use client'

import { INTL_LOCALE, localeFromAcceptLanguage, type AppLocale } from '@beaconhs/i18n'
import { captureBrowserDiagnostic } from '@/lib/browser-diagnostics'
import { PRODUCT_NAME } from '@/lib/brand'
import { reloadForStaleChunk } from '@/lib/stale-chunk-reload'
import { LogoMark } from '@/components/brand-logo'
import { useEffect, useState } from 'react'
import * as Sentry from '@sentry/nextjs'

// global-error replaces the root layout, so there is no next-intl provider here and
// `useTranslations` would throw inside the error boundary. The copy lives in this file as
// tuples [heading, body, reference label, retry label], outside the message catalogue on purpose.
type Copy = readonly [string, string, string, string]
const COPY: Record<AppLocale, Copy> = {
  en: [
    `${PRODUCT_NAME} could not start`,
    'No action was reported as complete. Try again; if this keeps happening, give your administrator the reference below.',
    'Reference:',
    'Try again',
  ],
  fr: [
    `${PRODUCT_NAME} n'a pas pu démarrer`,
    "Aucune action n'a été signalée comme terminée. Essayez à nouveau; si cela continue, donnez à votre administrateur la référence ci-dessous.",
    'Référence :',
    'Réessayer',
  ],
  es: [
    `${PRODUCT_NAME} no pudo iniciar`,
    'No se informó que ninguna acción se haya completado. Inténtalo de nuevo; si esto sigue ocurriendo, da a tu administrador la referencia de abajo.',
    'Referencia:',
    'Intentar de nuevo',
  ],
}

// Colours live in a stylesheet so a `prefers-color-scheme: dark` variant is possible.
const STYLES = `
.ge-body{margin:0;background:#f8fafc;color:#0f172a;font-family:sans-serif}
.ge-main{min-height:100vh;display:grid;place-items:center;padding:1rem}
.ge-card{width:100%;max-width:30rem;box-sizing:border-box;border:1px solid #fecaca;border-radius:.75rem;background:#fff;padding:1.5rem;text-align:center}
.ge-mark{display:block;margin:0 auto 1rem}
.ge-title{margin:0;font-size:1.25rem}
.ge-text{margin:.75rem 0 0;color:#475569;line-height:1.5}
.ge-ref{color:#64748b;font-family:monospace;font-size:.75rem}
.ge-btn{margin-top:1.25rem;border:0;border-radius:.5rem;background:#1971c2;color:#fff;cursor:pointer;font:inherit;font-weight:600;padding:.65rem 1rem}
@media (prefers-color-scheme:dark){
.ge-body{background:#020617;color:#f1f5f9}
.ge-card{background:#0f172a;border-color:#7f1d1d}
.ge-text{color:#cbd5e1}
.ge-ref{color:#94a3b8}
.ge-btn{background:#4dabf7;color:#00294f}
}
`

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  const [locale, setLocale] = useState<AppLocale>('en')

  useEffect(() => {
    void reloadForStaleChunk(error)
    captureBrowserDiagnostic('react_boundary', error)
    try {
      Sentry.captureException(error)
    } catch {
      // Error reporting must not prevent recovery.
    }
  }, [error])

  useEffect(() => {
    setLocale(localeFromAcceptLanguage(navigator.languages.join(',')))
  }, [])

  const [heading, body, reference, retry] = COPY[locale]
  return (
    <html lang={INTL_LOCALE[locale]}>
      <body className="ge-body">
        <style>{STYLES}</style>
        <main className="ge-main">
          <section role="alert" aria-labelledby="global-error-title" className="ge-card">
            <LogoMark width={48} height={48} className="ge-mark" />
            <h1 id="global-error-title" className="ge-title">
              {heading}
            </h1>
            <p className="ge-text">{body}</p>
            {error.digest ? (
              <p className="ge-ref">
                {reference} {error.digest}
              </p>
            ) : null}
            <button type="button" onClick={reset} className="ge-btn">
              {retry}
            </button>
          </section>
        </main>
      </body>
    </html>
  )
}
