import { ApiError } from './errors'

export const MAX_OFFSET = 100_000

/** A deeper page is refused, not clamped: a client that keeps paging would loop. */
export function parseOffset(params: URLSearchParams): number {
  const offset = Math.max(0, Math.trunc(Number(params.get('offset') ?? 0)) || 0)
  if (offset > MAX_OFFSET) {
    throw ApiError.invalid(`offset must be at most ${MAX_OFFSET}; narrow the results with filters`)
  }
  return offset
}
