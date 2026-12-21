'use client'

import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react'
import { useTranslations } from 'next-intl'
import { Button, Input, Label, Textarea } from '@beaconhs/ui'
import {
  BUG_REPORT_MAX_DESCRIPTION_CHARS,
  BUG_REPORT_MAX_SCREENSHOT_BYTES,
  BUG_REPORT_SCREENSHOT_EXTENSIONS,
} from '@/lib/bug-report-limits'
import { toast } from '@/lib/toast'

const SCREENSHOT_ACCEPT = Object.keys(BUG_REPORT_SCREENSHOT_EXTENSIONS).join(',')
const SCREENSHOT_MB = BUG_REPORT_MAX_SCREENSHOT_BYTES / 1024 / 1024

export function BugReportDialog({ pathname, onClose }: { pathname: string; onClose: () => void }) {
  const t = useTranslations('BugReport')
  const common = useTranslations('Common')
  const [description, setDescription] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === 'Escape' && !busy) onClose()
    }
    document.addEventListener('keydown', onKey)
    const previous = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.removeEventListener('keydown', onKey)
      document.body.style.overflow = previous
    }
  }, [busy, onClose])

  function clearFile() {
    setFile(null)
    if (fileInput.current) fileInput.current.value = ''
  }

  function pickFile(event: ChangeEvent<HTMLInputElement>) {
    const picked = event.target.files?.[0] ?? null
    if (!picked) {
      setFile(null)
      return
    }
    if (!Object.hasOwn(BUG_REPORT_SCREENSHOT_EXTENSIONS, picked.type)) {
      clearFile()
      setError(t('screenshotType'))
      return
    }
    if (picked.size > BUG_REPORT_MAX_SCREENSHOT_BYTES) {
      clearFile()
      setError(t('screenshotTooLarge', { size: SCREENSHOT_MB }))
      return
    }
    setFile(picked)
    setError(null)
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const trimmed = description.trim()
    if (!trimmed || busy) return
    setBusy(true)
    setError(null)
    const body = new FormData()
    body.set('description', trimmed)
    body.set('pathname', pathname)
    body.set('pageTitle', document.title)
    body.set('viewport', `${window.innerWidth}x${window.innerHeight}`)
    if (file) body.set('screenshot', file)
    try {
      const response = await fetch('/api/bug-reports', { method: 'POST', body })
      if (response.status === 201) {
        toast.success(t('sent'))
        onClose()
        return
      }
      const payload = (await response.json().catch(() => null)) as { error?: unknown } | null
      setError(failureMessage(typeof payload?.error === 'string' ? payload.error : undefined))
    } catch {
      setError(t('failed'))
    } finally {
      setBusy(false)
    }
  }

  function failureMessage(code: string | undefined): string {
    switch (code) {
      case 'rate_limited':
        return t('rateLimited')
      case 'too_large':
      case 'screenshot_too_large':
        return t('screenshotTooLarge', { size: SCREENSHOT_MB })
      case 'screenshot_type':
        return t('screenshotType')
      case 'unavailable':
        return t('unavailable')
      default:
        return t('failed')
    }
  }

  return (
    <div
      className="fixed inset-0 z-[60] flex items-start justify-center bg-slate-900/40 px-4 py-10 backdrop-blur-[2px] sm:items-center"
      onClick={busy || description ? undefined : onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="bug-report-title"
        className="w-full max-w-lg overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-900"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="border-b border-slate-100 px-5 py-4 dark:border-slate-800">
          <h2
            id="bug-report-title"
            className="text-base font-semibold text-slate-900 dark:text-slate-100"
          >
            {t('reportBug')}
          </h2>
        </div>

        <form onSubmit={submit}>
          <div className="space-y-4 px-5 py-4">
            <div className="space-y-1.5">
              <Label htmlFor="bug-report-description">{t('descriptionLabel')}</Label>
              <Textarea
                id="bug-report-description"
                rows={5}
                required
                autoFocus
                maxLength={BUG_REPORT_MAX_DESCRIPTION_CHARS}
                disabled={busy}
                value={description}
                onChange={(event) => setDescription(event.target.value)}
                aria-describedby="bug-report-description-help"
              />
              <p
                id="bug-report-description-help"
                className="text-sm text-slate-500 dark:text-slate-400"
              >
                {t('descriptionHelp')}
              </p>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="bug-report-screenshot">{t('screenshotLabel')}</Label>
              <Input
                ref={fileInput}
                id="bug-report-screenshot"
                type="file"
                accept={SCREENSHOT_ACCEPT}
                disabled={busy}
                onChange={pickFile}
                aria-describedby="bug-report-screenshot-help"
                className="h-auto py-1.5 file:mr-3 file:rounded file:border-0 file:bg-slate-100 file:px-2.5 file:py-1 file:text-sm file:font-medium file:text-slate-700 dark:file:bg-slate-800 dark:file:text-slate-200"
              />
              <p
                id="bug-report-screenshot-help"
                className="text-sm text-slate-500 dark:text-slate-400"
              >
                {t('screenshotHint', { size: SCREENSHOT_MB })}
              </p>
              {file ? (
                <button
                  type="button"
                  className="text-sm text-teal-700 underline-offset-2 hover:underline dark:text-teal-400"
                  onClick={clearFile}
                  disabled={busy}
                >
                  {t('removeScreenshot')}
                </button>
              ) : null}
            </div>

            <p className="text-sm text-slate-500 dark:text-slate-400">{t('contextNote')}</p>

            {error ? (
              <p role="alert" className="text-sm text-red-600 dark:text-red-400">
                {error}
              </p>
            ) : null}
          </div>

          <div className="flex flex-wrap justify-end gap-2 border-t border-slate-100 px-5 py-3 dark:border-slate-800">
            <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
              {common('cancel')}
            </Button>
            <Button type="submit" disabled={busy || !description.trim()}>
              {busy ? t('sending') : t('send')}
            </Button>
          </div>
        </form>
      </div>
    </div>
  )
}
