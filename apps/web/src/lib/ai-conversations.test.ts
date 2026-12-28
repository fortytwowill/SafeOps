import { expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/auth', () => ({ requireRequestContext: vi.fn() }))
import * as actions from './ai-conversations'

// Every export of this 'use server' file can be called from the browser.
it('lets no browser store messages, which could pass as answers of the assistant', () => {
  expect(actions).toHaveProperty('getConversationMessagePage')
  expect(actions).not.toHaveProperty('appendMessage')
  expect(actions).not.toHaveProperty('createConversation')
})
