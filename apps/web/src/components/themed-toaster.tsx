'use client'

import { Toaster } from 'sonner'
import { useTheme } from './theme-provider'

export function ThemedToaster() {
  const { resolvedTheme } = useTheme()
  return <Toaster richColors position="top-right" theme={resolvedTheme} />
}
