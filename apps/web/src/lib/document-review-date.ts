import { dateIsoInTimeZone } from '@/lib/datetime'

export function resolveDocumentNextReviewOn(
  submittedDate: string | null,
  reviewFrequencyMonths: number | null,
  reviewedAt: Date,
  timeZone: string,
): string | null {
  if (submittedDate) return submittedDate
  if (!reviewFrequencyMonths) return null
  const [year = 0, month = 1, day = 1] = dateIsoInTimeZone(reviewedAt, timeZone)
    .split('-')
    .map(Number)
  const targetMonth = month - 1 + reviewFrequencyMonths
  const targetYear = year + Math.floor(targetMonth / 12)
  const targetMonthOfYear = targetMonth % 12
  const lastDay = new Date(Date.UTC(targetYear, targetMonthOfYear + 1, 0)).getUTCDate()
  return `${targetYear}-${String(targetMonthOfYear + 1).padStart(2, '0')}-${String(Math.min(day, lastDay)).padStart(2, '0')}`
}
