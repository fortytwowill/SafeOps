import { GeneratedValue } from '@/i18n/generated'
import { requireSuperAdmin } from '@/lib/auth'

// Every page under /platform is deployment-wide. This redirects a tenant user
// early, but each page must call requireSuperAdmin() itself as well.
export default async function PlatformLayout({ children }: { children: React.ReactNode }) {
  await requireSuperAdmin()
  return (
    <>
      <GeneratedValue value={children} />
    </>
  )
}
