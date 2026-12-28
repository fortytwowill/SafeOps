import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'

vi.mock('next/navigation', () => ({
  usePathname: () => '/people/1',
  useSearchParams: () => new URLSearchParams({ from: '/people', fromLabel: 'Call 555-0100 now' }),
}))
vi.mock('@/i18n/generated', () => ({
  GeneratedValue: ({ value }: { value: ReactNode }) => value,
  useGeneratedTranslations: () => (_key: string, values: { value0: string }) =>
    `Back to ${values.value0}`,
  useGeneratedValueTranslations: () => (value: string) => value,
}))
import { SmartBackLink } from './smart-back-link'

it('names the target itself, not with text from the address', () => {
  const html = renderToStaticMarkup(<SmartBackLink href="/feed" label="Feed" />)
  expect(html).toContain('href="/people"')
  expect(html).toContain('Back to people')
  expect(html).not.toContain('555-0100')
})
