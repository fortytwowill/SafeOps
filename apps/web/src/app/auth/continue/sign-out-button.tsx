'use client'

import { GeneratedText, GeneratedValue, useGeneratedTranslations } from '@/i18n/generated'

import { useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { ConfirmRoot } from '@/lib/confirm'
import { discardDeviceDrafts } from '@/lib/offline-drafts/sign-out'
import { signOutOfDevice } from '@/lib/sign-out'
import { Button } from '@beaconhs/ui'

export function SignOutButton({ userId }: { userId: string }) {
  const tGenerated = useGeneratedTranslations()
  const router = useRouter()
  const [pending, startTransition] = useTransition()
  return (
    <>
      <Button
        type="button"
        variant="outline"
        disabled={pending}
        onClick={() =>
          startTransition(async () => {
            if (!(await discardDeviceDrafts([userId], tGenerated))) return
            await signOutOfDevice()
            router.replace('/login')
          })
        }
      >
        <GeneratedValue
          value={
            pending ? (
              <GeneratedText id="m_0445a4b68b7d56" />
            ) : (
              <GeneratedText id="m_15fa385f9d4f64" />
            )
          }
        />
      </Button>
      <ConfirmRoot />
    </>
  )
}
