import { randomUUID } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { beginAttempt, withdrawAttempt } from './rate-limit'

if (!['localhost', '127.0.0.1'].includes(new URL(process.env.REDIS_URL ?? '').hostname))
  throw new Error('Backoff tests require an isolated localhost Redis')

const policy = { freeAttempts: 3, baseSeconds: 60, maxSeconds: 200, memorySeconds: 600 }
const seconds = (ms: number) => Math.ceil(ms / 1000)

describe('attempt backoff', () => {
  it('allows the free attempts, then makes the caller wait', async () => {
    const key = randomUUID()
    for (let attempt = 0; attempt < 3; attempt++)
      expect(await beginAttempt(key, policy)).toEqual({ allowed: true, retryAfterMs: 0 })
    const refused = await beginAttempt(key, policy)
    expect(refused.allowed).toBe(false)
    expect(seconds(refused.retryAfterMs)).toBe(60)
  })

  it('doubles the wait after every further attempt, up to the maximum', async () => {
    const key = randomUUID()
    const quick = { ...policy, baseSeconds: 1, maxSeconds: 3 }
    for (let attempt = 0; attempt < 3; attempt++) await beginAttempt(key, quick)
    expect(seconds((await beginAttempt(key, quick)).retryAfterMs)).toBe(1)
    for (const wait of [2, 3]) {
      const { retryAfterMs } = await beginAttempt(key, quick)
      await new Promise((resolve) => setTimeout(resolve, retryAfterMs + 20))
      expect((await beginAttempt(key, quick)).allowed).toBe(true)
      expect(seconds((await beginAttempt(key, quick)).retryAfterMs)).toBe(wait)
    }
  })

  it('counts simultaneous attempts one by one', async () => {
    const key = randomUUID()
    const results = await Promise.all(Array.from({ length: 20 }, () => beginAttempt(key, policy)))
    expect(results.filter((result) => result.allowed)).toHaveLength(3)
  })

  it('withdraws one attempt', async () => {
    const key = randomUUID()
    for (let attempt = 0; attempt < 3; attempt++) await beginAttempt(key, policy)
    await withdrawAttempt(key)
    expect((await beginAttempt(key, policy)).allowed).toBe(true)
    expect((await beginAttempt(key, policy)).allowed).toBe(false)
  })

  it('can forget attempts from the first one, however many follow', async () => {
    const key = randomUUID()
    const brief = { ...policy, memorySeconds: 1, fromFirst: true }
    await beginAttempt(key, brief)
    await new Promise((resolve) => setTimeout(resolve, 600))
    await beginAttempt(key, brief)
    await new Promise((resolve) => setTimeout(resolve, 600))
    for (let attempt = 0; attempt < 3; attempt++)
      expect((await beginAttempt(key, brief)).allowed).toBe(true)
  })
})
