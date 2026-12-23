import { getGeneratedTranslations } from '@/i18n/generated.server'

import { GeneratedText, GeneratedValue } from '@/i18n/generated'
import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { getSessionCookie } from 'better-auth/cookies'
import { Alert, AlertDescription } from '@beaconhs/ui'
import { Logo } from '@/components/brand-logo'
import { getCurrentUserId } from '@/lib/auth'
import { authContinuationPath } from '@/lib/auth-return-path'
import { pickString } from '@/lib/list-params'
import { LoginForm } from './login-form'

export async function generateMetadata() {
  const tGenerated = await getGeneratedTranslations()
  return { title: tGenerated('m_1d1210bb1b1dca') }
}

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const sp = await searchParams
  const continueHref = authContinuationPath(pickString(sp.next))
  const userId = await getCurrentUserId()
  if (userId) redirect(continueHref as any)
  const justReset = sp.reset === '1'
  // A session cookie that no longer signs the visitor in: the server ended the session.
  // shortcut: a failed session lookup also reads as expired, split getCurrentUserId's error case if outages make this notice wrong.
  const sessionExpired = !justReset && getSessionCookie(await headers()) !== null
  return (
    <main className="grid min-h-screen place-items-center px-4">
      <div className="w-full max-w-sm space-y-6">
        <div className="text-center">
          <Logo animated className="mx-auto h-11 w-auto" />
          <h1 className="mt-5 text-xl font-semibold">
            <GeneratedText id="m_1d1210bb1b1dca" />
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            <GeneratedText id="m_089a5f11450410" />
          </p>
        </div>
        <GeneratedValue
          value={
            justReset ? (
              <Alert variant="success">
                <AlertDescription>
                  <GeneratedText id="m_014a407c031b05" />
                </AlertDescription>
              </Alert>
            ) : null
          }
        />
        <GeneratedValue
          value={
            sessionExpired ? (
              <Alert variant="info">
                <AlertDescription>
                  <GeneratedText id="m_01ab85be37f09e" />
                </AlertDescription>
              </Alert>
            ) : null
          }
        />
        <LoginForm continueHref={continueHref} />
        <p className="text-center text-xs text-slate-500">
          <GeneratedText id="m_03c06c8469b155" />
        </p>
      </div>
    </main>
  )
}
