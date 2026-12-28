import { randomUUID } from 'node:crypto'
import { beforeEach, expect, it, vi } from 'vitest'

const queue = vi.hoisted(() => ({ calls: 0, render: async (): Promise<unknown> => null }))
vi.mock('@beaconhs/jobs', () => ({
  renderPdfOnDemand: () => {
    queue.calls += 1
    return queue.render()
  },
}))
vi.mock('@beaconhs/storage', () => ({
  getObject: async () => Buffer.from('pdf'),
  deleteObject: async () => undefined,
}))

import { renderOnDemandPdfResponse, withRenderShare } from './pdf-route'

if (!['localhost', '127.0.0.1'].includes(new URL(process.env.REDIS_URL ?? '').hostname)) {
  throw new Error('PDF limit tests require a localhost Redis')
}
const artifact = { r2Key: 'k', filename: 'a.pdf', sizeBytes: 3 }
const viewer = () => ({ tenantId: randomUUID(), userId: randomUUID(), impersonation: null })
const view = (who: ReturnType<typeof viewer>) => renderOnDemandPdfResponse(who, {} as never)

beforeEach(() => {
  queue.calls = 0
  queue.render = async () => artifact
})

it('lets one person hold two of the shared render slots, and leaves the rest to others', async () => {
  const finish: (() => void)[] = []
  queue.render = () => new Promise((resolve) => finish.push(() => resolve(artifact)))
  const person = viewer()
  const running = [view(person), view(person)]
  await vi.waitFor(() => expect(queue.calls).toBe(2))

  const refused = await view(person)
  expect(refused.status).toBe(429)
  expect(Number(refused.headers.get('retry-after'))).toBeGreaterThan(0)

  const colleague = view({ ...person, userId: randomUUID() })
  await vi.waitFor(() => expect(queue.calls).toBe(3))

  finish.forEach((done) => done())
  for (const response of await Promise.all([...running, colleague])) {
    expect(response.status).toBe(200)
  }
  queue.render = async () => artifact
  expect((await view(person)).status).toBe(200)
})

it('frees the slot of a failed render', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  queue.render = async () => {
    throw new Error('timed out')
  }
  const person = viewer()
  const statuses: number[] = []
  for (let n = 0; n < 4; n += 1) statuses.push((await view(person)).status)
  expect(statuses).toEqual([504, 504, 504, 504])
})

it('keeps the message of a failed render out of the answer', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  for (const [detail, status] of [
    ['connect ECONNREFUSED 10.0.0.4:9000', 500],
    ['Key t/secret.docx not found', 404],
    ['job 12 timed out on queue pdf at redis:6379', 504],
  ] as const) {
    queue.render = async () => {
      throw new Error(detail)
    }
    const response = await view(viewer())
    expect(response.status).toBe(status)
    expect(await response.text()).not.toMatch(/10\.0|secret|redis/)
  }
})

it('stops one person who keeps asking for PDFs', async () => {
  const person = viewer()
  const statuses: number[] = []
  // Two windows' worth, so a minute that ends during the test cannot hide the limit.
  for (let n = 0; n < 45; n += 1) statuses.push((await view(person)).status)
  expect(statuses).toContain(429)
  expect(queue.calls).toBeLessThanOrEqual(40)
})

it('counts a PDF rendered here against the same share', async () => {
  const person = viewer()
  const finish: (() => void)[] = []
  const here = () =>
    withRenderShare(
      person,
      () => new Promise((resolve) => finish.push(() => resolve(new Response()))),
    )
  const running = [here(), here()]
  await vi.waitFor(() => expect(finish).toHaveLength(2))
  expect((await view(person)).status).toBe(429)
  expect((await here()).status).toBe(429)
  finish.forEach((done) => done())
  await Promise.all(running)
})
