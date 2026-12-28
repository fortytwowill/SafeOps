'use client'

import { useTransition } from 'react'
import { RefreshCw } from 'lucide-react'
import { Button } from '@beaconhs/ui'
import { confirmDialog } from '@/lib/confirm'
import { useOnlineAction } from '@/lib/offline-drafts/use-online-action'
import { toast } from '@/lib/toast'
import { useGeneratedValueTranslations } from '@/i18n/generated'
import { replaceBadgeLink } from '../_actions/people'

export function ReplaceBadgeLinkButton({ id }: { id: string }) {
  const translate = useGeneratedValueTranslations()
  const [pending, start] = useTransition()
  const runOnline = useOnlineAction()
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      disabled={pending}
      onClick={() => {
        start(async () => {
          const confirmed = await confirmDialog({
            title: translate('Replace badge link'),
            message: translate(
              'The QR code on every badge printed for this person stops working. Print a new badge afterwards.',
            ),
            confirmLabel: translate('Replace badge link'),
            tone: 'danger',
          })
          if (!confirmed) return
          await runOnline('finish', async () => {
            const result = await replaceBadgeLink(id)
            if (result.ok) toast.success(translate('Badge link replaced. Print a new badge.'))
            else toast.error(translate(result.error))
          })
        })
      }}
    >
      <RefreshCw size={14} /> {translate('Replace badge link')}
    </Button>
  )
}
