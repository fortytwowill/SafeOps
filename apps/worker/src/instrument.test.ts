import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { gunzipSync } from 'node:zlib'
import { expect, it, vi } from 'vitest'

it('sends a failed job without SQL parameters, console lines or link tokens', async () => {
  // Built here, because a report also quotes the source lines around the error.
  const person = ['Sam', 'Payne'].join(' ')
  const token = '3f9a0c1d'.repeat(5)
  const sent: string[] = []
  const server = createServer((request, response) => {
    const chunks: Buffer[] = []
    request.on('data', (chunk: Buffer) => chunks.push(chunk))
    request.on('end', () => {
      const body = Buffer.concat(chunks)
      sent.push((body[0] === 0x1f ? gunzipSync(body) : body).toString('utf8'))
      response.end('{}')
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  vi.stubEnv('SENTRY_DSN', `http://key@127.0.0.1:${(server.address() as AddressInfo).port}/1`)
  vi.spyOn(console, 'log').mockImplementation(() => undefined)
  try {
    const { captureWorkerFailure, flushObservability } = await import('./instrument')
    console.log(`mail for ${person}`)
    captureWorkerFailure(
      new Error(`Failed query: insert into "email_log" values ($1)\nparams: ${person}`, {
        cause: new Error(`no route to https://a.test/verify/${token}`),
      }),
      { queue: 'emails', jobId: '7', jobName: 'send' },
    )
    await flushObservability()
    const report = sent.join('\n')
    expect(report).toContain('Failed query (details removed)')
    expect(report).toContain('https://a.test/verify/[id]')
    expect(report).toContain('emails')
    expect(report).not.toContain(person)
    expect(report).not.toContain(token)
  } finally {
    server.close()
    vi.unstubAllEnvs()
  }
})
