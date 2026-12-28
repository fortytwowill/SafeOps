import type { LanguageModelMiddleware } from 'ai'

/**
 * Ends a non-streaming call after `timeoutMs` in total. The transport only limits the
 * silence between two chunks, so a provider that sends a byte now and then could hold
 * a worker slot without end. Streams are read by someone who can stop them.
 */
export function totalDeadlineMiddleware(timeoutMs: number): LanguageModelMiddleware {
  return {
    specificationVersion: 'v3',
    transformParams: async ({ type, params }) => {
      if (type !== 'generate') return params
      const deadline = AbortSignal.timeout(timeoutMs)
      return {
        ...params,
        abortSignal: params.abortSignal
          ? AbortSignal.any([params.abortSignal, deadline])
          : deadline,
      }
    },
  }
}
