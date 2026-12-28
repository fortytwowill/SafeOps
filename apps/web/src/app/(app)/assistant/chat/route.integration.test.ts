import { randomUUID } from 'node:crypto'
import { expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
const ctx = {
  tenantId: randomUUID(),
  userId: randomUUID(),
  permissions: new Set(['assistant.use']),
}
vi.mock('@/lib/auth', () => ({ getRequestContext: async () => ctx }))

import { POST } from './route'

const turn = (headers?: HeadersInit) =>
  POST(new Request('http://localhost/assistant/chat', { method: 'POST', body: '[', headers }))

it('refuses a member who starts more than twenty turns in a minute', async () => {
  // The turns fall into two windows at most, so one of them always gets more than twenty.
  const replies: Response[] = []
  for (let i = 0; i < 41; i++) replies.push(await turn())
  expect(replies[0]?.status).toBe(400)
  const refused = replies.find((reply) => reply.status === 429)
  expect(Number(refused?.headers.get('Retry-After'))).toBeGreaterThan(0)
  ctx.userId = randomUUID()
  expect((await turn()).status).toBe(400)
})

it.each([
  ['cross-site', 403],
  ['same-site', 403],
  ['same-origin', 400],
])('answers a %s request with %i', async (site, status) => {
  ctx.userId = randomUUID()
  expect((await turn({ 'sec-fetch-site': site })).status).toBe(status)
})
