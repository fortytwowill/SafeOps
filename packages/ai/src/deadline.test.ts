import assert from 'node:assert/strict'
import * as http from 'node:http'
import * as https from 'node:https'
import { createServer, type AddressInfo } from 'node:net'
import test from 'node:test'
// @ts-expect-error This package compiles without Bun's types; `bun test` provides the module.
import { mock } from 'bun:test'
import { createOpenAICompatible } from '@ai-sdk/openai-compatible'
import { generateText, wrapLanguageModel } from 'ai'
import { MockLanguageModelV4 } from 'ai/test'
import { getModel, secureAiFetch } from './client'
import { totalDeadlineMiddleware } from './deadline'

// The transport only dials public addresses, so this one is sent to a local server.
const PUBLIC_ADDRESS = '8.8.8.8'
const realHttps = { ...https }
let port = 0
mock.module('node:https', () => ({
  ...realHttps,
  request: (options: https.RequestOptions, onResponse: (r: http.IncomingMessage) => void) =>
    http.request({ ...options, protocol: 'http:', hostname: '127.0.0.1', port }, onResponse),
}))

test('a provider that trickles its reply is cut off at the total deadline', async () => {
  let closed = false
  const server = createServer((socket) => {
    socket.on('error', () => {})
    socket.once('data', () => {
      socket.write(
        'HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nTransfer-Encoding: chunked\r\n\r\n',
      )
      const drip = setInterval(() => socket.write('1\r\n \r\n'), 20)
      socket.on('close', () => {
        closed = true
        clearInterval(drip)
      })
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  port = (server.address() as AddressInfo).port
  try {
    const model = wrapLanguageModel({
      model: createOpenAICompatible({
        name: 'custom',
        apiKey: 'k',
        baseURL: `https://${PUBLIC_ADDRESS}/v1`,
        fetch: secureAiFetch,
      })('m'),
      middleware: totalDeadlineMiddleware(300),
    })
    const outcome = await Promise.race([
      generateText({ model, prompt: 'x', maxRetries: 0 }).then(
        () => 'replied',
        () => 'stopped',
      ),
      new Promise((resolve) => setTimeout(() => resolve('still waiting'), 2_000)),
    ])
    assert.equal(outcome, 'stopped')
    await new Promise((resolve) => setTimeout(resolve, 100))
    assert.equal(closed, true)
  } finally {
    server.close()
  }
})

test('every resolved model carries the deadline and keeps the caller’s own signal', async () => {
  let signal: AbortSignal | undefined
  const model = wrapLanguageModel({
    model: new MockLanguageModelV4({
      doGenerate: async (options) => {
        signal = options.abortSignal
        throw new Error('stop here')
      },
    }),
    middleware: totalDeadlineMiddleware(60_000),
  })
  const caller = new AbortController()
  await assert.rejects(
    generateText({ model, prompt: 'x', maxRetries: 0, abortSignal: caller.signal }),
  )
  assert.equal(signal?.aborted, false)
  caller.abort()
  assert.equal(signal?.aborted, true)

  let sent: AbortSignal | undefined
  const realFetch = globalThis.fetch
  globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
    sent = init?.signal ?? undefined
    throw new Error('stop here')
  }) as typeof fetch
  try {
    const resolved = getModel({ provider: 'anthropic', apiKey: 'k' }, 'fast')
    assert.ok(resolved)
    await assert.rejects(generateText({ model: resolved, prompt: 'x', maxRetries: 0 }))
  } finally {
    globalThis.fetch = realFetch
  }
  assert.ok(sent)
})
