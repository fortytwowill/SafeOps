import { cn, Skeleton } from '@beaconhs/ui'
import { LogoMark } from './brand-logo'

/**
 * Page-change placeholder for routes without a page-shaped skeleton: the mark over three bars.
 * It has no hooks, so it also renders above the providers. The mark waits 0.3 s
 * (safeops-theme.css), so a fast page change shows the bars only.
 */
export function BrandLoader({ label, className }: { label: string; className?: string }) {
  return (
    <div
      role="progressbar"
      aria-label={label}
      className={cn('grid place-items-center content-center gap-6 p-6', className)}
    >
      <LogoMark aria-hidden="true" className="brand-loader-mark h-12 w-12" />
      <div className="w-full max-w-xs space-y-3">
        <Skeleton className="mx-auto h-4 w-2/3" />
        <Skeleton className="h-3 w-full" />
        <Skeleton className="mx-auto h-3 w-1/2" />
      </div>
    </div>
  )
}
