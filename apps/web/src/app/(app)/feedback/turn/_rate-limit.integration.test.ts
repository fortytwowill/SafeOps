import { randomUUID } from 'node:crypto'
import { expect, it, vi } from 'vitest'

const auth = vi.hoisted(() => ({ context: null as unknown }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/auth', () => ({
  getRequestContext: async () => auth.context,
  getSessionUser: async () => null,
}))
vi.mock('next-intl/server', () => ({ getTranslations: async () => (key: string) => key }))

import { POST } from './route'

if (!['localhost', '127.0.0.1'].includes(new URL(process.env.REDIS_URL ?? '').hostname)) {
  throw new Error('Feedback limit tests require a localhost Redis')
}

it('stops one person after 20 turns without affecting a colleague', async () => {
  const signIn = (tenantId: string) => {
    auth.context = {
      tenantId,
      userId: randomUUID(),
      isSuperAdmin: false,
      permissions: new Set(['feedback.use']),
    }
  }
  // An unreadable body is refused before any model or database work.
  const turn = async () =>
    (await POST(new Request('http://localhost/', { method: 'POST', body: '{' }))).status
  const tenantId = randomUUID()
  signIn(tenantId)
  for (let n = 0; n < 20; n++) expect(await turn()).toBe(400)
  expect(await turn()).toBe(429)
  signIn(tenantId)
  expect(await turn()).toBe(400)
})
