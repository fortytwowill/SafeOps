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
