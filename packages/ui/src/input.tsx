import * as React from 'react'
import { cn, FIELD_CLASSES } from './utils'

export type InputProps = React.InputHTMLAttributes<HTMLInputElement>

export const Input = React.forwardRef<HTMLInputElement, InputProps>(
  ({ className, ...props }, ref) => (
    <input ref={ref} className={cn('flex h-10', FIELD_CLASSES, className)} {...props} />
  ),
)
Input.displayName = 'Input'
