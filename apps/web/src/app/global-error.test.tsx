import { renderToString } from 'react-dom/server'
import { expect, it, vi } from 'vitest'

vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }))

import GlobalError from './global-error'

// global-error renders with no next-intl provider; a hook that needs one would throw here.
it('renders without any provider, with the product name, the reference and a dark variant', () => {
  const html = renderToString(
    <GlobalError error={Object.assign(new Error('boom'), { digest: 'abc123' })} reset={() => {}} />,
  )
  expect(html).toContain('SafeOps could not start')
  expect(html).not.toContain('BeaconHS')
  expect(html).toContain('abc123')
  expect(html).toContain('prefers-color-scheme:dark')
  expect(html).toMatch(/<svg[^>]*width="48"[^>]*height="48"/)
})
