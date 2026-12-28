import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, it, vi } from 'vitest'
import type { TenantNavConfig } from '@beaconhs/db/schema'

const store = vi.hoisted(() => ({ saved: [] as { config: unknown }[] }))
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/audit', () => ({ recordAudit: vi.fn() }))
vi.mock('@/lib/auth', () => ({
  requireRequestContext: async () => ({
    tenantId: 't',
    isSuperAdmin: false,
    permissions: new Set(['admin.nav.manage']),
    db: (run: (tx: unknown) => unknown) =>
      run({
        insert: () => ({
          values: (row: { config: unknown }) => {
            store.saved.push(row)
            return { onConflictDoUpdate: async () => undefined }
          },
        }),
      }),
  }),
}))

import { NavIcon } from '@/components/sidebar-nav'
import { pinFormToSidebar, saveNavConfig } from './_actions'

const TEMPLATE = '6f1c1d0e-3a63-4a0f-9a59-1f1f3c0a7a10'
const save = (item: unknown) =>
  saveNavConfig({
    version: 1,
    groups: [{ id: 'main', label: 'Main', items: [item] }],
  } as TenantNavConfig)

beforeEach(() => {
  store.saved = []
})

it.each([
  { kind: 'module', moduleKey: 'incidents', label: { broken: true } },
  { kind: 'module', moduleKey: 'incidents', iconKey: { broken: true } },
  { kind: 'form', templateId: TEMPLATE, label: ['a'] },
  { kind: 'form', templateId: 'not-a-uuid' },
  { kind: 'link', href: '/x', label: 'X', iconKey: 7 },
  { kind: 'link', href: 'http://[', label: 'X' },
  { kind: 'link', href: ' JavaScript:alert(1)', label: 'X' },
  { kind: 'link', href: 'data:text/html,x', label: 'X' },
])('refuses a layout that would break the sidebar for everyone: %j', async (item) => {
  expect((await save(item)).ok).toBe(false)
  expect(store.saved).toEqual([])
})

it.each(['/reports', 'https://example.com/a', 'mailto:safety@example.com', 'tel:+15550100'])(
  'stores a link to %s',
  async (href) => {
    expect(await save({ kind: 'link', href, label: 'X' })).toEqual({ ok: true })
  },
)

it('refuses to pin something that is not a form id', async () => {
  expect((await pinFormToSidebar('not-a-uuid')).ok).toBe(false)
  expect(store.saved).toEqual([])
})

it('stores the known fields of a valid layout and drops the rest', async () => {
  const item = { kind: 'form', templateId: TEMPLATE, label: 'Talks', iconKey: 'bell', hidden: true }
  expect(await save({ ...item, extra: 'x' })).toEqual({ ok: true })
  expect(store.saved[0]!.config).toMatchObject({ groups: [{ items: [item] }] })
  expect(JSON.stringify(store.saved)).not.toContain('extra')
})

it('shows the neutral icon for a key that only exists on Object.prototype', () => {
  expect(renderToStaticMarkup(<NavIcon iconKey="constructor" />)).toBe(
    renderToStaticMarkup(<NavIcon iconKey="gauge-that-does-not-exist" />),
  )
})
