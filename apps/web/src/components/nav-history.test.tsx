// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'

const at = vi.hoisted(() => ({ pathname: '/people/1' }))
vi.mock('next/navigation', () => ({
  usePathname: () => at.pathname,
  useSearchParams: () => new URLSearchParams(),
}))
vi.mock('@beaconhs/auth/client', () => ({ signOut: async () => {} }))
import { signOutOfDevice } from '@/lib/sign-out'
import { NavHistoryTracker, useNavBack } from './nav-history'

function Page() {
  const back = useNavBack(at.pathname)
  return (
    <>
      <NavHistoryTracker />
      <a>{back?.noun ?? 'none'}</a>
    </>
  )
}

it('forgets the pages of the last person at sign-out', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  const stored = new Map<string, string>()
  vi.stubGlobal('sessionStorage', {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => void stored.set(key, value),
    removeItem: (key: string) => void stored.delete(key),
  })
  const container = document.createElement('div')
  const page = createRoot(container)
  document.title = 'Ana Diaz'
  await act(async () => page.render(<Page />))
  at.pathname = '/dashboard'
  document.title = 'Dashboard'
  await act(async () => page.render(<Page />))
  expect(container.textContent).toBe('Ana Diaz')
  expect([...stored.values()].join()).toContain('Ana Diaz')

  await act(async () => signOutOfDevice())
  expect(container.textContent).toBe('none')
  expect(stored.size).toBe(0)
  await act(async () => {
    page.unmount()
  })
  vi.unstubAllGlobals()
})
