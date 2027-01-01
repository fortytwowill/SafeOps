// @vitest-environment jsdom
import { act, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const calls = vi.hoisted(() => [] as string[])
const drafts = vi.hoisted(() => ({ pending: 0 }))
vi.mock('@beaconhs/auth/client', () => ({ signOut: async () => void calls.push('signOut') }))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: (to: string) => void calls.push(to) }),
}))
vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key, useLocale: () => 'en' }))
vi.mock('@/app/(app)/account/actions', () => ({ setMyLanguage: vi.fn() }))
vi.mock('@/i18n/generated', () => ({
  GeneratedText: ({ id }: { id: string }) => id,
  GeneratedValue: ({ value }: { value: ReactNode }) => value,
  useGeneratedTranslations: () => (key: string) => key,
  useGeneratedValueTranslations: () => (value: string) => value,
}))
vi.mock('@/components/theme-toggle', () => ({ ThemeToggle: () => null }))
vi.mock('@/lib/offline-drafts/engine', () => ({
  getDraftSyncEngine: () => ({
    pendingCountForUser: async () => drafts.pending,
    purgeUser: async (userId: string) => void calls.push(`purge ${userId}`),
  }),
}))
vi.mock('@/lib/offline-drafts/provider', () => ({ useOfflineDraftsContext: () => null }))
import { SignOutButton } from '@/app/auth/continue/sign-out-button'
import { AccountMenu } from '@/components/account-menu'

let root: Root
let container: HTMLDivElement
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  calls.length = 0
  drafts.pending = 0
  const unsubscribe = async () => void calls.push('unsubscribe')
  Object.defineProperty(navigator, 'serviceWorker', {
    configurable: true,
    value: {
      getRegistration: async () => ({
        pushManager: { getSubscription: async () => ({ unsubscribe }) },
      }),
    },
  })
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})
afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  Reflect.deleteProperty(navigator, 'serviceWorker')
})

const click = (button: Element | null | undefined) =>
  act(async () => {
    if (!button) throw new Error('Button is missing')
    button.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  })

it('stops push on the device from the account menu', async () => {
  await act(async () =>
    root.render(<AccountMenu name="Ana Diaz" email="ana@example.test" isSuperAdmin={false} />),
  )
  await click(container.querySelector('[aria-label=accountMenu]'))
  await click(
    [...document.querySelectorAll('button[role=menuitem]')].find((item) =>
      item.textContent!.includes('signOut'),
    ),
  )
  expect(calls).toEqual(['unsubscribe', 'signOut', '/login'])
})

it('stops push on the device from the sign-in continuation page', async () => {
  await act(async () => root.render(<SignOutButton userId="user-1" />))
  await click(container.querySelector('button'))
  expect(calls).toEqual(['purge user-1', 'unsubscribe', 'signOut', '/login'])
})

it('asks before it deletes unsent drafts on the sign-in continuation page', async () => {
  drafts.pending = 2
  await act(async () => root.render(<SignOutButton userId="user-1" />))
  await click(container.querySelector('button'))
  const answer = (n: number) => document.querySelectorAll('[role=dialog] button')[n]
  await click(answer(0))
  expect(calls).toEqual([])
  await click(container.querySelector('button'))
  await click(answer(1))
  expect(calls).toEqual(['purge user-1', 'unsubscribe', 'signOut', '/login'])
})
