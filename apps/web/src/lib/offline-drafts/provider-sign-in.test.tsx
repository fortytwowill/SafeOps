// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'

const engine = vi.hoisted(() => ({ setOnline: vi.fn(), drain: vi.fn(), signedIn: vi.fn() }))
vi.mock('./engine', () => ({ getDraftSyncEngine: () => engine }))
vi.mock('@/lib/toast', () => ({ toast: { error: vi.fn() } }))
vi.mock('@/i18n/generated', () => ({ useGeneratedTranslations: () => (key: string) => key }))
import { OfflineDraftsProvider } from './provider'

it('tells the engine who signed in when their pages open, and only then', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  const root = createRoot(document.createElement('div'))
  const render = (tenantId: string, userId: string) =>
    act(async () =>
      root.render(
        <OfflineDraftsProvider tenantId={tenantId} userId={userId} actorUserId={null}>
          page
        </OfflineDraftsProvider>,
      ),
    )
  await render('t', 'member')
  await render('t', 'member')
  expect(engine.signedIn.mock.calls).toEqual([['member']])
  await render('t', 'other')
  expect(engine.signedIn.mock.calls).toEqual([['member'], ['other']])
  await act(async () => root.unmount())
})
