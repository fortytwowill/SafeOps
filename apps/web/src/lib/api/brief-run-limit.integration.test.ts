import { randomUUID } from 'node:crypto'
import { expect, it, vi } from 'vitest'
import type { RequestContext } from '@beaconhs/tenant'

const generate = vi.hoisted(() => vi.fn())
const hourly = vi.hoisted(() => ({ fails: false }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/auth', () => ({ requireRequestContext: async () => null }))
vi.mock('@/lib/audit', () => ({ recordAudit: vi.fn() }))
vi.mock('@/lib/briefs/generate', () => ({ generateBriefRunNow: generate }))
vi.mock('@beaconhs/jobs/rate-limit', async (original) => {
  const actual = await original<typeof import('@beaconhs/jobs/rate-limit')>()
  const consumeRateLimit: typeof actual.consumeRateLimit = async (input) => {
    if (hourly.fails) throw new Error('Redis is down')
    return actual.consumeRateLimit(input)
  }
  return { ...actual, consumeRateLimit }
})
import { generateBriefRunApi } from './briefs'

const redisUrl = process.env.REDIS_URL
if (!redisUrl || !['localhost', '127.0.0.1'].includes(new URL(redisUrl).hostname))
  throw new Error('Brief run limit tests require an isolated localhost Redis')

const briefId = randomUUID()
const brief = { id: briefId, name: 'B', specVersion: 1, status: 'active', spec: { sources: [] } }
function start(tenantId: string) {
  const query: object = new Proxy(
    {},
    {
      get: (_target, name) =>
        name === 'then' ? (done: (rows: unknown[]) => void) => done([brief]) : () => query,
    },
  )
  const ctx = {
    tenantId,
    timezone: 'UTC',
    db: (run: (tx: unknown) => unknown) => run({ select: () => query }),
  } as unknown as RequestContext
  return generateBriefRunApi(ctx, 'key', briefId, { from: '2026-01-01', to: '2026-01-02' })
}
const limited = { status: 429 }

it('runs two briefs of a workspace at once and refuses the third', async () => {
  const tenantId = randomUUID()
  const finish: (() => void)[] = []
  generate.mockImplementation(
    () => new Promise((_resolve, reject) => finish.push(() => reject(new Error('model failed')))),
  )
  const running = [start(tenantId), start(tenantId)]
  const settled = Promise.allSettled(running)
  await vi.waitFor(() => expect(finish).toHaveLength(2))
  await expect(start(tenantId)).rejects.toMatchObject(limited)
  expect(generate).toHaveBeenCalledTimes(2)

  // A run that failed frees its place, and other workspaces are not affected.
  generate.mockRejectedValue(new Error('reached the model'))
  await expect(start(randomUUID())).rejects.toThrow('reached the model')
  finish.forEach((end) => end())
  await settled
  await expect(start(tenantId)).rejects.toThrow('reached the model')
})

it('limits the runs of a workspace per hour', async () => {
  const tenantId = randomUUID()
  generate.mockReset().mockRejectedValue(new Error('reached the model'))
  for (let i = 0; i < 60; i++) await start(tenantId).catch(() => undefined)
  expect(generate).toHaveBeenCalledTimes(60)
  await expect(start(tenantId)).rejects.toMatchObject(limited)
})

it('frees the place of a run whose hourly check failed', async () => {
  const tenantId = randomUUID()
  generate.mockReset().mockRejectedValue(new Error('reached the model'))
  hourly.fails = true
  for (let i = 0; i < 2; i++) await expect(start(tenantId)).rejects.toMatchObject({ status: 503 })
  hourly.fails = false
  await expect(start(tenantId)).rejects.toThrow('reached the model')
})
