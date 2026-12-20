import http from 'node:http'
import * as Sentry from '@sentry/node'
import type { ErrorEvent } from '@sentry/node'
import { afterEach, expect, it } from 'vitest'
import { NO_PII_DATA_COLLECTION } from './sentry-data-collection'

afterEach(async () => {
  await Sentry.close(1_000)
})

it('keeps cookies, headers, user info and query strings out of captured events', async () => {
  const events: ErrorEvent[] = []
  Sentry.init({
    dsn: 'http://key@127.0.0.1:1/1',
    dataCollection: NO_PII_DATA_COLLECTION,
    beforeSend: (event) => {
      events.push(event)
      return null
    },
  })
  const server = http.createServer((_req, res) => {
    Sentry.captureException(new Error('boom'))
    res.end('ok')
  })
  await new Promise<void>((resolve) => server.listen(0, resolve))
  const { port } = server.address() as { port: number }
  await fetch(`http://127.0.0.1:${port}/path?token=secret123`, {
    headers: { cookie: 'sid=abc', authorization: 'Bearer zzz' },
  })
  await Sentry.flush(2_000)
  server.close()

  expect(events).toHaveLength(1)
  const [event] = events
  expect(event?.user?.ip_address).toBeUndefined()
  expect(event?.request?.cookies).toBeUndefined()
  expect(event?.request?.headers).toBeUndefined()
  expect(event?.request?.query_string).toBeUndefined()
  expect(JSON.stringify(event?.request ?? {})).not.toContain('secret123')
})
