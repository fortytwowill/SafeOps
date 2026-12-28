import { expect, it, vi } from 'vitest'
import type { BhqlResult } from '@beaconhs/analytics'
import { cachedCardResult, withCardSlot } from './_card-cache'

const result = (rows: number) =>
  ({
    shape: 'flat',
    columns: [{ key: 'a' }],
    rows: Array(rows).fill({ a: 1 }),
    rowCount: rows,
    truncated: false,
  }) as unknown as BhqlResult
const query = (rows = 1) => vi.fn(async () => result(rows))

it('runs identical cards that load together once', async () => {
  const run = query()
  await Promise.all([1, 2, 3].map(() => cachedCardResult('same', run)))
  expect(run).toHaveBeenCalledTimes(1)
})

it('keeps at most 500 entries whatever keys viewers choose', async () => {
  const first = query()
  await cachedCardResult('first', first)
  for (let i = 0; i < 499; i++) await cachedCardResult(`a${i}`, query())
  await cachedCardResult('first', first)
  expect(first).toHaveBeenCalledTimes(1)
  await cachedCardResult('one more', query())
  await cachedCardResult('first', first)
  expect(first).toHaveBeenCalledTimes(2)
})

it('does not keep a very large result, and evicts the oldest when cells run out', async () => {
  const huge = query(200_001)
  await cachedCardResult('huge', huge)
  await cachedCardResult('huge', huge)
  expect(huge).toHaveBeenCalledTimes(2)

  const oldest = query(200_000)
  await cachedCardResult('oldest', oldest)
  for (let i = 0; i < 10; i++) await cachedCardResult(`big${i}`, query(200_000))
  await cachedCardResult('oldest', oldest)
  expect(oldest).toHaveBeenCalledTimes(2)
})

it('forgets a failed query', async () => {
  const run = vi.fn().mockRejectedValueOnce(new Error('timeout')).mockResolvedValue(result(1))
  await expect(cachedCardResult('fails', run)).rejects.toThrow('timeout')
  await expect(cachedCardResult('fails', run)).resolves.toBeTruthy()
})

it('runs four queries at a time for one viewer without holding up another', async () => {
  let running = 0
  let most = 0
  const finish: (() => void)[] = []
  const slow = async () => {
    most = Math.max(most, ++running)
    await new Promise<void>((resolve) => finish.push(resolve))
    running -= 1
  }
  const all = Array.from({ length: 10 }, () => withCardSlot('a', slow))
  await expect(withCardSlot('b', async () => 'ran')).resolves.toBe('ran')
  while (finish.length) {
    finish.shift()!()
    await new Promise((resolve) => setTimeout(resolve))
  }
  await Promise.all(all)
  expect(most).toBe(4)
})

it('frees the slot of a failed query', async () => {
  const fail = async () => Promise.reject(new Error('no'))
  for (let i = 0; i < 6; i++) await expect(withCardSlot('c', fail)).rejects.toThrow('no')
  await expect(withCardSlot('c', async () => 'ran')).resolves.toBe('ran')
})
