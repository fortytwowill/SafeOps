import assert from 'node:assert/strict'
import test from 'node:test'
import { generateText, streamText, wrapLanguageModel } from 'ai'
import { MockLanguageModelV4, convertArrayToReadableStream } from 'ai/test'
import { meteringMiddleware, type AiUsageEvent } from './metering'

const usage = {
  inputTokens: { total: 11, noCache: 11, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 7, text: 7, reasoning: undefined },
}
const identity = { feature: 'test', tier: 'fast', provider: 'mock', model: 'mock-1' } as const

test('meteringMiddleware records token counts for generate and stream calls', async () => {
  const events: AiUsageEvent[] = []
  const model = wrapLanguageModel({
    model: new MockLanguageModelV4({
      doGenerate: async () => ({
        content: [{ type: 'text', text: 'hello' }],
        finishReason: { unified: 'stop', raw: 'stop' },
        usage,
        warnings: [],
      }),
      doStream: async () => ({
        stream: convertArrayToReadableStream([
          { type: 'text-start', id: '1' },
          { type: 'text-delta', id: '1', delta: 'hi' },
          { type: 'text-end', id: '1' },
          { type: 'finish', finishReason: { unified: 'stop', raw: 'stop' }, usage },
        ]),
      }),
    }),
    middleware: meteringMiddleware((e) => events.push(e), identity),
  })

  assert.equal((await generateText({ model, prompt: 'x' })).text, 'hello')
  assert.equal(await streamText({ model, prompt: 'x' }).text, 'hi')
  assert.deepEqual(
    events.map((e) => [e.outcome, e.inputTokens, e.outputTokens]),
    [
      ['succeeded', 11, 7],
      ['succeeded', 11, 7],
    ],
  )
})

test('meteringMiddleware records a failed call without swallowing the error', async () => {
  const events: AiUsageEvent[] = []
  const model = wrapLanguageModel({
    model: new MockLanguageModelV4({
      doGenerate: async () => {
        throw new Error('provider down')
      },
    }),
    middleware: meteringMiddleware((e) => events.push(e), identity),
  })
  await assert.rejects(generateText({ model, prompt: 'x', maxRetries: 0 }), /provider down/)
  assert.equal(events.length, 1)
  assert.equal(events[0]?.outcome, 'failed')
  assert.equal(events[0]?.error, 'provider down')
})

/** A provider stream that sends some text and then stays open, or fails. */
function unfinishedModel(events: AiUsageEvent[], failure?: Error) {
  return wrapLanguageModel({
    model: new MockLanguageModelV4({
      doStream: async () => ({
        stream: new ReadableStream({
          start(controller) {
            controller.enqueue({ type: 'text-start', id: '1' })
            controller.enqueue({ type: 'text-delta', id: '1', delta: 'a'.repeat(400) })
          },
          pull(controller) {
            if (failure) controller.error(failure)
          },
        }),
      }),
    }),
    middleware: meteringMiddleware((e) => events.push(e), identity),
  })
}
const call = {
  prompt: [{ role: 'user' as const, content: [{ type: 'text' as const, text: 'b'.repeat(800) }] }],
}

test('a stream the reader cancels still counts against the budget, once', async () => {
  const events: AiUsageEvent[] = []
  const { stream } = await unfinishedModel(events).doStream(call)
  const reader = stream.getReader()
  await reader.read()
  await reader.read()
  await reader.cancel()
  assert.equal(events.length, 1)
  assert.equal(events[0]?.outcome, 'failed')
  assert.equal(events[0]?.outputTokens, 100)
  assert.ok((events[0]?.inputTokens ?? 0) >= 200)
})

test('a stream that breaks half way still counts against the budget, once', async () => {
  const events: AiUsageEvent[] = []
  const { stream } = await unfinishedModel(events, new Error('socket closed')).doStream(call)
  const reader = stream.getReader()
  await assert.rejects(async () => {
    for (;;) if ((await reader.read()).done) return
  }, /socket closed/)
  assert.deepEqual(
    events.map((e) => [e.outcome, e.error]),
    [['failed', 'socket closed']],
  )
  assert.ok((events[0]?.inputTokens ?? 0) >= 200)
})

test('a turn the member stops counts against the budget, even when nothing reads it', async () => {
  const events: AiUsageEvent[] = []
  const stop = new AbortController()
  await unfinishedModel(events).doStream({ ...call, abortSignal: stop.signal })
  stop.abort()
  assert.equal(events.length, 1)
  assert.ok((events[0]?.inputTokens ?? 0) >= 200)
})
