import { expect, it, vi } from 'vitest'
import { reloadForStaleChunk } from './stale-chunk-reload'

const stale = Object.assign(new Error('Failed to load chunk'), { name: 'ChunkLoadError' })

function setup() {
  const stored = new Map<string, string>()
  const clock = { time: 1_000_000 }
  return {
    clock,
    deps: {
      storage: {
        getItem: (key: string) => stored.get(key) ?? null,
        setItem: (key: string, value: string) => void stored.set(key, value),
      },
      now: () => clock.time,
      flush: vi.fn(async () => {}),
      reload: vi.fn(),
    },
  }
}

it('sends pending work, reloads once, and reloads again only after a minute', async () => {
  const { deps, clock } = setup()
  expect(await reloadForStaleChunk(stale, deps)).toBe(true)
  expect(deps.flush).toHaveBeenCalledBefore(deps.reload)

  clock.time += 10_000
  expect(await reloadForStaleChunk(stale, deps)).toBe(false)
  expect(deps.reload).toHaveBeenCalledTimes(1)

  clock.time += 51_000
  expect(await reloadForStaleChunk(stale, deps)).toBe(true)
  expect(deps.reload).toHaveBeenCalledTimes(2)
})

it('leaves other errors alone', async () => {
  const { deps } = setup()
  expect(await reloadForStaleChunk(new Error('boom'), deps)).toBe(false)
  expect(deps.flush).not.toHaveBeenCalled()
  expect(deps.reload).not.toHaveBeenCalled()
})

it('does not reload when the loop guard cannot be read', async () => {
  const { deps } = setup()
  deps.storage.getItem = () => {
    throw new Error('blocked')
  }
  expect(await reloadForStaleChunk(stale, deps)).toBe(false)
  expect(deps.reload).not.toHaveBeenCalled()
})

it('does not reload when pending work cannot be delivered', async () => {
  const { deps } = setup()
  deps.flush.mockRejectedValue(new Error('offline'))
  expect(await reloadForStaleChunk(stale, deps)).toBe(false)
  expect(deps.reload).not.toHaveBeenCalled()
})
