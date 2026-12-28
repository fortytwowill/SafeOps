'use client'

import { useTransition } from 'react'
import { Eye, Play } from 'lucide-react'
import { Button } from '@beaconhs/ui'
import { GeneratedText, useGeneratedValueTranslations } from '@/i18n/generated'
import { toast } from '@/lib/toast'
import { queueSync } from '../_actions'

export function SyncButtons({ connectionId }: { connectionId: string }) {
  const tGeneratedValue = useGeneratedValueTranslations()
  const [pending, startTransition] = useTransition()
  const queue = (trigger: 'manual' | 'preview') =>
    startTransition(async () => {
      const result = await queueSync(connectionId, trigger)
      if (result.ok) toast.success(tGeneratedValue('Queued. The result appears in Run history.'))
      else toast.error(tGeneratedValue(result.error))
    })
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button variant="outline" disabled={pending} onClick={() => queue('preview')}>
        <Eye size={14} /> <GeneratedText id="m_11d37007232de5" />
      </Button>
      <Button variant="outline" disabled={pending} onClick={() => queue('manual')}>
        <Play size={14} /> <GeneratedText id="m_088d61d7784bcf" />
      </Button>
    </div>
  )
}
