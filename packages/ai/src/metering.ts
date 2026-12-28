// Per-call AI usage metering. Every model resolved through `getModel` with a
// usage sink on its config is wrapped in this middleware, so token counts and
// latency are recorded for generate AND stream calls without touching the call
// sites. The sink decides where the event goes (Admin → AI → Usage).

import type { LanguageModelMiddleware } from 'ai'

export type AiUsageEvent = {
  feature: string
  tier: 'fast' | 'smart'
  provider: string
  model: string
  inputTokens: number
  outputTokens: number
  latencyMs: number
  outcome: 'succeeded' | 'failed'
  error: string | null
}

/** Receives one event per model call. Must not throw; failures are its own concern. */
export type AiUsageSink = (event: AiUsageEvent) => void

type UsageCounts = { inputTokens: number; outputTokens: number }

function countsOf(usage: unknown): UsageCounts {
  const record = (usage ?? {}) as {
    inputTokens?: number | { total?: number }
    outputTokens?: number | { total?: number }
  }
  const total = (value: number | { total?: number } | undefined): number => {
    const n = typeof value === 'number' ? value : value?.total
    return typeof n === 'number' && Number.isFinite(n) && n > 0 ? Math.round(n) : 0
  }
  return { inputTokens: total(record.inputTokens), outputTokens: total(record.outputTokens) }
}

function errorMessage(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).slice(0, 500)
}

const CHARS_PER_TOKEN = 4

type CallParams = Parameters<NonNullable<LanguageModelMiddleware['wrapStream']>>[0]['params']

/** Rough size of the text sent. shortcut: images and files count as nothing. */
function estimateInputTokens(prompt: CallParams['prompt']): number {
  const text = JSON.stringify(prompt, (key, value: unknown) => (key === 'data' ? undefined : value))
  return Math.ceil(text.length / CHARS_PER_TOKEN)
}

/** A refused call costs nothing; one we stopped had already reached the provider. */
function rejectedCounts(params: CallParams): UsageCounts {
  return {
    inputTokens: params.abortSignal?.aborted ? estimateInputTokens(params.prompt) : 0,
    outputTokens: 0,
  }
}

export function meteringMiddleware(
  sink: AiUsageSink,
  identity: Pick<AiUsageEvent, 'feature' | 'tier' | 'provider' | 'model'>,
): LanguageModelMiddleware {
  const emit = (started: number, counts: UsageCounts, error: unknown | null) => {
    try {
      sink({
        ...identity,
        ...counts,
        latencyMs: Math.max(0, Date.now() - started),
        outcome: error === null ? 'succeeded' : 'failed',
        error: error === null ? null : errorMessage(error),
      })
    } catch {
      // Metering never breaks the model call.
    }
  }
  return {
    specificationVersion: 'v3',
    wrapGenerate: async ({ doGenerate, params }) => {
      const started = Date.now()
      try {
        const result = await doGenerate()
        emit(started, countsOf(result.usage), null)
        return result
      } catch (error) {
        emit(started, rejectedCounts(params), error)
        throw error
      }
    },
    wrapStream: async ({ doStream, params }) => {
      const started = Date.now()
      let result: Awaited<ReturnType<typeof doStream>>
      try {
        result = await doStream()
      } catch (error) {
        emit(started, rejectedCounts(params), error)
        throw error
      }
      let counts: UsageCounts | null = null
      let outputChars = 0
      let recorded = false
      const record = (error: unknown | null) => {
        if (recorded) return
        recorded = true
        // Tokens are reported in the last part only. A reply that ends early was
        // still paid for, so count an estimate instead of nothing.
        const known = counts ?? {
          inputTokens: estimateInputTokens(params.prompt),
          outputTokens: Math.ceil(outputChars / CHARS_PER_TOKEN),
        }
        emit(started, known, error ?? (counts ? null : 'The reply ended before it was complete.'))
      }
      let streamError: unknown | null = null
      // After a stop, nothing may read or cancel the stream any more.
      params.abortSignal?.addEventListener('abort', () => record(params.abortSignal?.reason), {
        once: true,
      })
      const reader = result.stream.getReader()
      const metered: typeof result.stream = new ReadableStream({
        async pull(controller) {
          try {
            const { done, value: part } = await reader.read()
            if (done) {
              record(streamError)
              controller.close()
              return
            }
            if (part.type === 'finish') counts = countsOf(part.usage)
            if (part.type === 'error') streamError = part.error
            if ('delta' in part && typeof part.delta === 'string') outputChars += part.delta.length
            controller.enqueue(part)
          } catch (error) {
            record(error)
            controller.error(error)
          }
        },
        async cancel(reason) {
          record(streamError)
          await reader.cancel(reason)
        },
      })
      return { ...result, stream: metered }
    },
  }
}
