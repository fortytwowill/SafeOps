'use client'

import { InputLabel } from '@mantine/core'
import * as React from 'react'
import { cn } from './utils'

export const Label = React.forwardRef<
  HTMLLabelElement,
  React.LabelHTMLAttributes<HTMLLabelElement>
>(({ className, ...props }, ref) => (
  <InputLabel
    {...props}
    ref={ref}
    className={cn('inline text-sm leading-none text-slate-900 dark:text-slate-100', className)}
  />
))
Label.displayName = 'Label'
