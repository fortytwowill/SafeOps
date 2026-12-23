import { BrandLoader } from '@/components/brand-loader'
import { PRODUCT_NAME } from '@/lib/brand'

// The root boundary can suspend on the first visit to another route too.
// Keep it provider-independent and never restart the tab's startup animation.
export default function Loading() {
  return <BrandLoader label={PRODUCT_NAME} className="h-full" />
}
