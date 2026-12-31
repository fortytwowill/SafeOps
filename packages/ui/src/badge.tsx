import * as React from 'react'
import { Badge as MantineBadge } from '@mantine/core'
import { cva, type VariantProps } from 'class-variance-authority'
import { cn } from './utils'

// Mantine's light badge in SafeOps colours. The resets keep sentence case
// (design brief) and let callers lay out their own icons with `gap-*`.
const badgeVariants = cva(
  'bhs-badge inline-flex h-auto w-auto cursor-[inherit] items-center justify-normal overflow-visible rounded-full border border-transparent px-2.5 py-0.5 text-xs leading-tight font-semibold tracking-normal normal-case transition-colors',
  {
    variants: {
      variant: {
        default: 'bg-teal-100 text-teal-800 dark:bg-teal-900/50 dark:text-teal-300',
        secondary: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200',
        outline:
          'border-slate-300 bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200',
        destructive: 'bg-red-100 text-red-700 dark:bg-red-900/50 dark:text-red-300',
        warning: 'bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-300',
        success: 'bg-green-100 text-green-800 dark:bg-green-900/50 dark:text-green-300',
      },
    },
    defaultVariants: { variant: 'default' },
  },
)

export function Badge({
  className,
  variant,
  ...props
}: Omit<React.HTMLAttributes<HTMLDivElement>, 'color'> & VariantProps<typeof badgeVariants>) {
  return (
    <MantineBadge
      variant="light"
      className={cn(badgeVariants({ variant }), className)}
      classNames={{ label: 'contents [text-align:inherit] [white-space:inherit]' }}
      {...props}
    />
  )
}
