import { randomUUID } from 'node:crypto'
import { expect, it } from 'vitest'
import { typedRecipientsAllowed } from './rate-limit'

if (!['localhost', '127.0.0.1'].includes(new URL(process.env.REDIS_URL ?? 'x:').hostname))
  throw new Error('Typed recipient tests require an isolated localhost Redis')

it('gives records from the API a larger budget than one person, but not an endless one', async () => {
  const tenantId = randomUUID()
  const sent = async (submitter: string | null) => {
    let allowed = 0
    while (allowed <= 10_000 && (await typedRecipientsAllowed(tenantId, submitter, 50)))
      allowed += 50
    return allowed
  }
  expect(await sent('user')).toBe(100)
  expect(await sent(null)).toBe(2_000)
  expect(await sent('another user')).toBe(100)
})
