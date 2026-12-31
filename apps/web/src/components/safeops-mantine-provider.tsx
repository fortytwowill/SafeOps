'use client'

// Mantine context for the UI kit (ADR 0015). The app's ThemeProvider stays the
// owner of light/dark; Mantine only follows it.

import { createTheme, MantineProvider } from '@mantine/core'
import { useTheme } from '@/components/theme-provider'

// Tailwind's slate, so Mantine surfaces sit on the app's own backgrounds.
const SLATE = [
  '#f8fafc',
  '#f1f5f9',
  '#e2e8f0',
  '#cbd5e1',
  '#cbd5e1',
  '#94a3b8',
  '#64748b',
  '#475569',
  '#334155',
  '#0f172a',
] as const
const DARK_SLATE = [
  '#e2e8f0',
  '#cbd5e1',
  '#94a3b8',
  '#64748b',
  '#334155',
  '#1e293b',
  '#0f172a',
  '#020617',
  '#01030f',
  '#000000',
] as const

const theme = createTheme({
  colors: { gray: SLATE, dark: DARK_SLATE },
  black: '#0f172a',
  defaultRadius: 'md',
  respectReducedMotion: true,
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
