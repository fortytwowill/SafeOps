import { randomUUID } from 'node:crypto'
import { DelayedError, type Job } from 'bullmq'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { createClient } from '@beaconhs/db'
import { tenantIntegrations, tenants } from '@beaconhs/db/schema'
import type { OutboundDispatchJob } from '@beaconhs/jobs'

const secureFetch = vi.hoisted(() => vi.fn())
vi.mock('@beaconhs/sync', async (original) => ({
  ...(await original<typeof import('@beaconhs/sync')>()),
  secureFetch,
}))

import { processOutboundDispatch } from './outbound'

for (const value of [process.env.SUPERADMIN_DATABASE_URL, process.env.REDIS_URL]) {
  if (!value || !['localhost', '127.0.0.1'].includes(new URL(value).hostname))
    throw new Error('Outbound delivery tests require isolated localhost services')
}
const admin = createClient({ url: process.env.SUPERADMIN_DATABASE_URL!, max: 1 })
const tenantId = randomUUID()

beforeAll(() =>
  admin.db.insert(tenants).values({ id: tenantId, slug: tenantId, name: 'Outbound delivery' }),
)
afterAll(async () => {
  await admin.db.delete(tenants).where(eq(tenants.id, tenantId))
  await admin.sql.end()
})
beforeEach(() => void secureFetch.mockReset())

async function automation(config: Record<string, unknown>): Promise<string> {
  const id = randomUUID()
  await admin.db.insert(tenantIntegrations).values({
    id,
    tenantId,
    name: 'Mirror',
    triggerKey: 'incident.created',
    destinationKey: 'http',
    enabled: true,
    config: { url: 'https://mirror.example.test/', method: 'POST', ...config },
  })
  return id
}

const moveToDelayed = vi.fn()
const run = (
  automationId: string,
  subjectId: string,
  title: string,
  extra: Partial<OutboundDispatchJob['event']> = {},
) =>
  processOutboundDispatch(
    {
      data: {
        tenantId,
        automationId,
        event: {
          type: 'incident.created',
          tenantId,
          subjectId,
          items: [{ title }],
          ...extra,
        },
      },
      moveToDelayed,
    } as unknown as Job<OutboundDispatchJob>,
    'token',
  )

it('delivers one record at a time, so two jobs cannot both send it', async () => {
  const automationId = await automation({ oncePerRecord: true })
  const subjectId = randomUUID()
  let answer = (_: Response) => {}
  secureFetch.mockReturnValueOnce(new Promise<Response>((resolve) => (answer = resolve)))
  const first = run(automationId, subjectId, 'A')
  await vi.waitFor(() => expect(secureFetch).toHaveBeenCalledTimes(1))

  await expect(run(automationId, subjectId, 'A')).rejects.toBeInstanceOf(DelayedError)
  expect(moveToDelayed).toHaveBeenCalledWith(expect.any(Number), 'token')
  secureFetch.mockResolvedValueOnce(new Response('ok'))
  await run(automationId, randomUUID(), 'another record')
  expect(secureFetch).toHaveBeenCalledTimes(2)

  answer(new Response('ok'))
  await first
  await run(automationId, subjectId, 'A')
  expect(secureFetch).toHaveBeenCalledTimes(2)
})

it('does not replace a newer snapshot with a late retry of an older one', async () => {
  const older = { occurredAt: '2026-12-01T10:00:00.000Z' }
  const newer = { occurredAt: '2026-12-01T10:05:00.000Z' }
  secureFetch.mockImplementation(async () => new Response('ok'))
  const automationId = await automation({ wholeEvent: true })
  const subjectId = randomUUID()
  await run(automationId, subjectId, 'new', newer)
  await run(automationId, subjectId, 'old', older)
  expect(secureFetch).toHaveBeenCalledTimes(1)
  await run(automationId, subjectId, 'new', newer) // sent again by an administrator
  expect(secureFetch).toHaveBeenCalledTimes(2)

  // Separate messages are not snapshots; a late one still counts.
  const messages = await automation({})
  await run(messages, subjectId, 'new', newer)
  await run(messages, subjectId, 'old', older)
  expect(secureFetch).toHaveBeenCalledTimes(4)
})
