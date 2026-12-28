import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'

const engine = vi.hoisted(() => ({
  drain: vi.fn(async () => undefined),
  pendingCountForUser: vi.fn(async (userId: string) => (userId === 'admin' ? 2 : 1)),
  purgeUser: vi.fn(async (_userId: string) => undefined),
}))
const confirm = vi.hoisted(() => vi.fn(async (_options: { message: string }) => true))
vi.mock('./engine', () => ({ getDraftSyncEngine: () => engine }))
vi.mock('@/lib/confirm', () => ({ confirmDialog: confirm }))
vi.mock('@/lib/toast', () => ({ toast: { error: vi.fn() } }))
vi.mock('@/i18n/generated', () => ({
  useGeneratedTranslations: () => (_key: string, values?: { value0: number }) =>
    String(values?.value0 ?? ''),
}))
import { OfflineDraftsProvider, useOfflineDraftsContext } from './provider'

function prepareSignOut(actorUserId: string | null): Promise<boolean> {
  let prepare: (() => Promise<boolean>) | undefined
  function Capture() {
    prepare = useOfflineDraftsContext()?.prepareSignOut
    return null
  }
  renderToStaticMarkup(
    <OfflineDraftsProvider tenantId="t" userId="member" actorUserId={actorUserId}>
      <Capture />
    </OfflineDraftsProvider>,
  )
  return prepare!()
}

it('removes the drafts of the admin as well when they sign out while viewing as a member', async () => {
  expect(await prepareSignOut('admin')).toBe(true)
  expect(confirm.mock.calls[0]![0].message).toBe('3')
  expect(engine.purgeUser.mock.calls).toEqual([['member'], ['admin']])

  engine.purgeUser.mockClear()
  await prepareSignOut(null)
  expect(engine.purgeUser.mock.calls).toEqual([['member']])
})
