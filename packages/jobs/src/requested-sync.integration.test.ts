import { randomUUID } from 'node:crypto'
import { expect, it } from 'vitest'
import { enqueueRequestedSync } from './queues/scheduled'

if (!['localhost', '127.0.0.1'].includes(new URL(process.env.REDIS_URL ?? '').hostname))
  throw new Error('Sync queue tests require an isolated localhost Redis')

it('tells whether the requested run was queued or another one holds the connection', async () => {
  const connection = { tenantId: randomUUID(), connectionId: randomUUID() }
  expect(await enqueueRequestedSync({ ...connection, trigger: 'preview' })).toBe(true)
  expect(await enqueueRequestedSync({ ...connection, trigger: 'manual' })).toBe(false)
  expect(
    await enqueueRequestedSync({ ...connection, connectionId: randomUUID(), trigger: 'manual' }),
  ).toBe(true)
})
