// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }))
vi.mock('next/navigation', () => ({ useRouter: () => router }))
vi.mock('@/i18n/generated', () => ({
  GeneratedText: ({ id }: { id: string }) => id,
  GeneratedValue: ({ value }: { value: unknown }) => value,
  useGeneratedTranslations: () => (value: string) => value,
  useGeneratedValueTranslations: () => (value: string) => value,
}))
vi.mock('@/i18n/use-intl-locale', () => ({ useIntlLocale: () => 'en-CA' }))
vi.mock('@/lib/ai-conversations', () => ({
  getConversationMessagePage: async () => ({ items: [], olderCursor: null }),
  listConversationPage: vi.fn(),
  listSharedConversationPage: vi.fn(),
}))
vi.mock('../_actions', () => ({
  deleteAssistantConversation: vi.fn(),
  renameAssistantConversation: vi.fn(),
}))
vi.mock('./message-parts', () => ({ MessageParts: () => null }))
vi.mock('./share-drawer', () => ({ ShareDrawer: () => null }))
vi.mock('./document-reader', () => ({
  DocumentReaderProvider: ({ children }: { children: unknown }) => children,
}))

import { handOffAssistantPrompt } from '@/lib/assistant/handoff'
import { AssistantApp } from './assistant-app'

const request = vi.fn(async () => new Response(null, { status: 503 }))
let root: Root
let host: HTMLDivElement

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('fetch', request)
  Element.prototype.scrollIntoView = vi.fn()
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
  request.mockClear()
  vi.unstubAllGlobals()
})

const empty = { items: [], nextCursor: null }
const open = (initialPrompt?: string) =>
  act(async () =>
    root.render(
      <AssistantApp
        ownConversations={empty}
        sharedConversations={empty}
        activeId={null}
        initialMessages={[]}
        initialOlderCursor={null}
        access="owner"
        canWrite
        aiEnabled
        initialPrompt={initialPrompt}
      />,
    ),
  )
const sent = () =>
  (request.mock.calls as unknown as [string, { body: string }][]).map(
    ([, init]) => (JSON.parse(init.body) as { prompt: string }).prompt,
  )

describe('assistant prompts', () => {
  it('fills the composer from a link without sending it', async () => {
    await open('list every worker')
    expect(request).not.toHaveBeenCalled()
    expect(host.querySelector('textarea')!.value).toBe('list every worker')
  })

  it('sends a prompt submitted in the app before the assistant opened, once', async () => {
    handOffAssistantPrompt('from the launcher')
    await open()
    await open()
    expect(sent()).toEqual(['from the launcher'])
  })

  it('drops a prompt that did not reach the assistant within 30 seconds', async () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(1_000)
    handOffAssistantPrompt('abandoned')
    now.mockReturnValue(31_001)
    await open()
    now.mockRestore()
    expect(request).not.toHaveBeenCalled()
  })

  it('gives a prompt back to the composer when the new chat fails to send', async () => {
    handOffAssistantPrompt('keep me')
    await open()
    expect(request).toHaveBeenCalledTimes(1)
    expect(host.querySelector('textarea')!.value).toBe('keep me')
  })

  it('sends a prompt submitted while the assistant is open', async () => {
    await open()
    await act(async () => handOffAssistantPrompt('again'))
    expect(sent()).toEqual(['again'])
  })

  it('does not pull the user back to a new chat that finishes after they left it', async () => {
    let resolveReply!: (response: Response) => void
    const reply = new Promise<Response>((resolve) => {
      resolveReply = resolve
    })
    request.mockImplementationOnce(() => reply)
    handOffAssistantPrompt('slow')
    await open()
    expect(request).toHaveBeenCalledTimes(1)
    await act(async () => root.render(<div />))
    await act(async () => {
      resolveReply(new Response(null, { status: 503, headers: { 'x-conversation-id': 'c-9' } }))
      await new Promise<void>((done) => window.setTimeout(done, 10))
    })
    expect(router.replace).not.toHaveBeenCalled()
    expect(router.refresh).not.toHaveBeenCalled()
  })
})
