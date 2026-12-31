import { ApiError } from './errors'

export const MAX_OFFSET = 100_000

/** `?limit=` kept inside 1..max; the fallback when it is absent, blank or not a number. */
export function parseLimit(params: URLSearchParams, fallback: number, max: number): number {
  const raw = params.get('limit')?.trim()
  const n = raw ? Number(raw) : Number.NaN
  return Number.isFinite(n) ? Math.min(Math.max(Math.trunc(n), 1), max) : fallback
}

/** A deeper page is refused, not clamped: a client that keeps paging would loop. */
export function parseOffset(params: URLSearchParams): number {
  const offset = Math.max(0, Math.trunc(Number(params.get('offset') ?? 0)) || 0)
  if (offset > MAX_OFFSET) {
    throw ApiError.invalid(`offset must be at most ${MAX_OFFSET}; narrow the results with filters`)
  }
  return offset
}
