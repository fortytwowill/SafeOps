import { randomUUID } from 'node:crypto'
import { beforeEach, expect, it, vi } from 'vitest'

const request = vi.hoisted(() => ({ headers: new Headers() }))
const requestPasswordReset = vi.hoisted(() => vi.fn())
vi.mock('next/headers', () => ({ headers: async () => request.headers }))
vi.mock('@beaconhs/auth', () => ({ getAuth: () => ({ api: { requestPasswordReset } }) }))
import { requestReset } from './actions'

const redisUrl = process.env.REDIS_URL
if (!redisUrl || !['localhost', '127.0.0.1'].includes(new URL(redisUrl).hostname))
  throw new Error('Password reset limit tests require an isolated localhost Redis')

let block = 0
function from(host: number) {
  request.headers = new Headers({ 'x-forwarded-for': `2001:db8:${run}:${block}::${host}` })
}
const run = randomUUID().slice(0, 4)
async function ask(email: string) {
  const form = new FormData()
  form.set('email', email)
  return requestReset(null, form)
}

beforeEach(() => {
  block += 1
  from(1)
  requestPasswordReset.mockReset()
})

it('stops mailing one account however many addresses ask', async () => {
  const email = `${randomUUID()}@example.com`
  for (let i = 1; i <= 8; i++) {
    from(i)
    expect(await ask(i % 2 ? email : email.toUpperCase())).toEqual({ sent: true })
  }
  expect(requestPasswordReset).toHaveBeenCalledTimes(5)
})

it('stops one address asking for many accounts, without touching other addresses', async () => {
  for (let i = 0; i < 35; i++) {
    expect(await ask(`${randomUUID()}@example.com`)).toEqual({ sent: true })
  }
  expect(requestPasswordReset).toHaveBeenCalledTimes(30)
  from(2)
  await ask(`${randomUUID()}@example.com`)
  expect(requestPasswordReset).toHaveBeenCalledTimes(31)
})
