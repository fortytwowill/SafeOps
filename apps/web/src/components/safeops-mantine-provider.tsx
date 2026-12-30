'use client'

// Mantine context for the UI kit (ADR 0015). The app's ThemeProvider stays the
// owner of light/dark; Mantine only follows it.

import { createTheme, MantineProvider } from '@mantine/core'
import { useTheme } from '@/components/theme-provider'

const theme = createTheme({
  primaryColor: 'blue',
  primaryShade: 8,
  // Text keeps the fonts Tailwind already sets on <body>.
  fontFamily: 'inherit',
  fontFamilyMonospace: 'var(--font-jetbrains-mono), ui-monospace, monospace',
})

export function SafeOpsMantineProvider({ children }: { children: React.ReactNode }) {
  const { resolvedTheme } = useTheme()
  return (
    <MantineProvider theme={theme} forceColorScheme={resolvedTheme}>
      {children}
    </MantineProvider>
  )
}
