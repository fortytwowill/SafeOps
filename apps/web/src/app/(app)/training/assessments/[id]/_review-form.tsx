'use client'

import { useTransition, type FormEvent, type ReactNode } from 'react'
import { Button } from '@beaconhs/ui'
import { GeneratedValue, useGeneratedValueTranslations } from '@/i18n/generated'
import { toast } from '@/lib/toast'
import { reviewAssessmentAttempt } from '../../_actions/assessments'

export function ReviewForm({ attemptId, children }: { attemptId: string; children: ReactNode }) {
  const tGeneratedValue = useGeneratedValueTranslations()
  const [pending, start] = useTransition()
  // Not `action`, which would clear the points and notes when the review is refused.
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    start(async () => {
      const result = await reviewAssessmentAttempt(attemptId, data)
      if (!result.ok) toast.error(tGeneratedValue(result.error))
    })
  }
  return (
    <form onSubmit={submit} className="space-y-5">
      <GeneratedValue value={children} />
      <div className="flex justify-end">
        <Button type="submit" disabled={pending}>
          <GeneratedValue value="Complete review" />
        </Button>
      </div>
    </form>
  )
}
