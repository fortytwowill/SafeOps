import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
const state = vi.hoisted(() => ({ log: {} as Record<string, unknown> }))
vi.mock('server-only', () => ({}))
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('not found')
  },
}))
vi.mock('@/i18n/generated.server', () => ({
  getGeneratedTranslations: async () => (key: string) => key,
  getGeneratedValueTranslations: async () => (value: ReactNode) => value,
}))
vi.mock('@/i18n/generated', () => ({
  GeneratedText: ({ id }: { id: string }) => id,
  GeneratedValue: ({ value }: { value: ReactNode }) => value,
  EnumLabel: ({ value }: { value: string }) => value,
}))
vi.mock('@beaconhs/ui', () => {
  const Pass = ({ children }: { children?: ReactNode }) => <div>{children}</div>
  return {
    Badge: Pass,
    Card: Pass,
    CardContent: Pass,
    CardHeader: Pass,
    CardTitle: Pass,
    DetailHeader: ({ title }: { title: ReactNode }) => <h1>{title}</h1>,
  }
})
vi.mock('@/components/section', () => ({
  Section: ({ children }: { children?: ReactNode }) => <section>{children}</section>,
}))
vi.mock('@/components/page-layout', () => ({
  DetailPageLayout: ({ header, children }: { header: ReactNode; children: ReactNode }) => (
    <main>
      {header}
      {children}
    </main>
  ),
}))
vi.mock('@/components/detail-grid', () => ({ DetailGrid: () => null }))
vi.mock('@/lib/auth', () => ({
  requireRequestContext: async () => ({
    tenantId: 'tenant',
    timezone: 'America/Toronto',
    locale: 'en',
    db: async () => ({ log: state.log, tenant: null }),
  }),
}))
import { EmailLogDetailView } from './detail-view'

const LINK = 'https://app.example/api/auth/magic-link/verify?token=abc123'
async function render() {
  return renderToStaticMarkup(
    await EmailLogDetailView({ id: 'log', scope: 'tenant', back: { href: '/', label: 'Back' } }),
  )
}
beforeEach(() => {
  state.log = {
    subject: 'Subject line',
    status: 'sent',
    recipients: ['worker@example.test'],
    htmlSize: 10,
    textSize: 10,
    createdAt: new Date('2026-01-05T12:00:00Z'),
    meta: {},
  }
})

describe('email log detail', () => {
  it.each([
    ['a sign-in email', 'auth'],
    ['a sign-in email stored without its category', null],
  ])('leaves out the content of %s', async (_name, categoryKey) => {
    Object.assign(state.log, {
      categoryKey,
      htmlBody: `<a href="${LINK}">Sign in</a>`,
      textBody: `Sign in: ${LINK}`,
    })
    const page = await render()
    expect(page).toContain('Subject line')
    expect(page).not.toContain('abc123')
    expect(page).not.toContain('<iframe')
  })

  it('shows the content of other emails', async () => {
    Object.assign(state.log, {
      categoryKey: 'incident',
      htmlBody: '<p>Incident body</p>',
      textBody: 'Incident text',
    })
    const page = await render()
    expect(page).toContain('Incident body')
    expect(page).toContain('Incident text')
  })
})
