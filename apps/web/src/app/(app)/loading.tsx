import { useGeneratedTranslations } from '@/i18n/generated'
import { BrandLoader } from '@/components/brand-loader'

// In-shell loading fallback for routes without their own skeleton. The brand
// splash belongs to the tab's first load only (root layout); navigating,
// searching, or filtering inside the app shows the mark over three bars, and
// the mark only appears when loading lasts.
export default function Loading() {
  const tGenerated = useGeneratedTranslations()
  return <BrandLoader label={tGenerated('m_0e65697ec32c03')} className="min-h-0 flex-1" />
}
