import * as React from 'react'
import { cn, FIELD_CLASSES } from './utils'

export type TextareaProps = React.TextareaHTMLAttributes<HTMLTextAreaElement>

export const Textarea = React.forwardRef<HTMLTextAreaElement, TextareaProps>(
  ({ className, ...props }, ref) => (
    <textarea ref={ref} className={cn('flex min-h-20', FIELD_CLASSES, className)} {...props} />
  ),
)
Textarea.displayName = 'Textarea'
