import { dateIsoInTimeZone } from '@/lib/datetime'

/**
 * True when a back-dated issue date (`YYYY-MM-DD`) is after today on the user's
 * clock. Compares calendar dates in the user's zone, the same rule the form's
 * `max` attribute uses, so the server never accepts a date the form forbids.
 */
export function isFutureIssueDate(iso: string, timeZone: string, now: Date = new Date()): boolean {
  return iso > dateIsoInTimeZone(now, timeZone)
}
