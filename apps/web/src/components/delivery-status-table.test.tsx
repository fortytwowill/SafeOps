import { describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { DeliveryStatusTable, type DeliveryRow } from './delivery-status-table'

vi.mock('@/components/search-input', () => ({ SearchInput: () => null }))
vi.mock('@/components/filter-bar', () => ({ FilterChips: () => null }))
vi.mock('@/components/pagination', () => ({ Pagination: () => null }))
vi.mock('@/i18n/generated.server', () => ({
  getGeneratedTranslations: async () => (key: string) => key,
}))
vi.mock('@/i18n/generated', () => ({
  GeneratedText: () => null,
  GeneratedValue: ({ value }: { value: unknown }) => value,
}))

const rows: DeliveryRow[] = [
  { id: '1', recipientEmail: 'Jane.Doe@Example.com', status: 'sent', error: null, sentAt: null },
  { id: '2', recipientEmail: 'other@example.com', status: 'sent', error: null, sentAt: null },
]

describe('DeliveryStatusTable search', () => {
  it('matches a mixed-case recipient address against a lowercase query', async () => {
    const element = await DeliveryStatusTable({
      rows,
      basePath: '/reports',
      currentParams: { deliveryQ: 'JANE.doe' },
      timezone: 'UTC',
      locale: 'en',
    })
    const html = renderToStaticMarkup(element)
    expect(html).toContain('Jane.Doe@Example.com')
    expect(html).not.toContain('other@example.com')
  })
})
