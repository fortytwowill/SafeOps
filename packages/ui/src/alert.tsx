import * as React from 'react'
import { Alert as MantineAlert } from '@mantine/core'
import { cva, type VariantProps } from 'class-variance-authority'
import { cn } from './utils'

// Mantine's light alert in SafeOps colours: flat tint, coloured title, body text
// in the normal text colour.
const alertVariants = cva(
  'w-full overflow-visible p-4 text-sm text-slate-900 dark:text-slate-100',
  {
    variants: {
      variant: {
        default: 'bg-slate-100 dark:bg-slate-800',
        destructive: 'bg-red-50 dark:bg-red-950/40 [&>h5]:text-red-700 dark:[&>h5]:text-red-300',
        warning:
          'bg-amber-50 dark:bg-amber-950/40 [&>h5]:text-amber-800 dark:[&>h5]:text-amber-300',
        success:
          'bg-green-50 dark:bg-green-950/40 [&>h5]:text-green-800 dark:[&>h5]:text-green-300',
        info: 'bg-sky-50 dark:bg-sky-950/40 [&>h5]:text-sky-800 dark:[&>h5]:text-sky-300',
      },
    },
    defaultVariants: { variant: 'default' },
  },
)

// Mantine nests the children three deep. `contents` keeps them direct children,
// so callers' `flex` and `gap-*` classes still reach them.
const CHILDREN_ONLY = {
  wrapper: 'contents',
  body: 'contents',
  message: 'contents text-inherit [font-size:inherit]',
}

export const Alert = React.forwardRef<
  HTMLDivElement,
  Omit<React.HTMLAttributes<HTMLDivElement>, 'color' | 'title'> & VariantProps<typeof alertVariants>
>(({ className, variant, ...props }, ref) => (
  <MantineAlert
    ref={ref}
    className={cn(alertVariants({ variant }), className)}
    classNames={CHILDREN_ONLY}
    {...props}
  />
))
Alert.displayName = 'Alert'

export const AlertTitle = ({ className, ...props }: React.HTMLAttributes<HTMLHeadingElement>) => (
  <h5 className={cn('mb-1 leading-tight font-semibold tracking-tight', className)} {...props} />
)

export const AlertDescription = ({
  className,
  ...props
}: React.HTMLAttributes<HTMLParagraphElement>) => (
  <div className={cn('text-sm leading-relaxed [&_p]:leading-relaxed', className)} {...props} />
)
