import { getAppMessages } from '@beaconhs/i18n/messages'
import { ForbiddenError } from '@beaconhs/tenant'
import { NextIntlClientProvider } from 'next-intl'
import { renderToString } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import AppError from './error'

vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }))

const render = (digest: string | undefined) =>
  renderToString(
    <NextIntlClientProvider locale="en" messages={getAppMessages('en')}>
      <AppError error={Object.assign(new Error('boom'), { digest })} reset={() => {}} />
    </NextIntlClientProvider>,
  )

it('shows a refusal, with no retry, for a ForbiddenError', () => {
  const html = render(new ForbiddenError('equipment.manage').digest)
  expect(html).toContain('You do not have access')
  expect(html).not.toContain('Try again')
})

it('shows the crash screen for any other error', () => {
  const html = render('123')
  expect(html).toContain('This page could not load')
  expect(html).toContain('Try again')
})
