'use client'

import { Button as MantineButton } from '@mantine/core'
import * as React from 'react'
import { cn } from './utils'

const MANTINE_VARIANTS = {
  default: { variant: 'filled' },
  outline: { variant: 'default' },
  secondary: { variant: 'light', color: 'gray' },
  ghost: { variant: 'subtle', color: 'gray' },
  destructive: { variant: 'filled', color: 'red' },
  link: { variant: 'transparent' },
} as const

// Heights stay what pages were laid out around; Mantine's own are taller.
const SIZE_CLASSES = {
  sm: 'h-8 px-3',
  md: 'h-10 px-4',
  lg: 'h-11 px-6',
  icon: 'h-10 w-10 px-0',
}

// The `dark:` backgrounds keep a caller's light-only `hover:bg-red-50` from winning in dark mode.
const VARIANT_CLASSES: Partial<Record<keyof typeof MANTINE_VARIANTS, string>> = {
  outline: 'dark:bg-slate-900 dark:hover:bg-slate-800/60',
  secondary: 'text-slate-900 dark:text-slate-100',
  ghost: 'text-slate-900 dark:text-slate-100 dark:hover:bg-slate-800',
  link: 'underline-offset-4 hover:underline',
}

export type ButtonProps = React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: keyof typeof MANTINE_VARIANTS | null
  size?: keyof typeof SIZE_CLASSES | null
  asChild?: boolean
}

type ChildProps = { className?: string; children?: React.ReactNode }

/** An element passed from a server component can arrive as a lazy reference. */
function resolveChild(node: React.ReactNode): React.ReactNode {
  const lazy = node as { $$typeof?: symbol; _payload?: PromiseLike<React.ReactNode> } | null
  return lazy?.$$typeof === Symbol.for('react.lazy') && lazy._payload
    ? React.use(lazy._payload)
    : node
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, type, children, ...props }, ref) => {
    const look = variant ?? 'default'
    const target = asChild ? resolveChild(children) : undefined
    const child = React.isValidElement<ChildProps>(target) ? target : undefined
    const shared = {
      ...props,
      ...MANTINE_VARIANTS[look],
      ref,
      size: 'sm',
      className: cn(
        'inline-flex items-center justify-center gap-2 leading-5 whitespace-nowrap',
        'overflow-visible',
        SIZE_CLASSES[size ?? 'md'],
        VARIANT_CLASSES[look],
        className,
      ),
      // Without Mantine's two wrapper spans, a caller's flex and gap classes
      // still arrange the button's own children.
      classNames: { inner: 'contents', label: 'contents whitespace-[inherit]' },
    }

    if (child) {
      return (
        <MantineButton
          {...shared}
          renderRoot={({ type: _type, className: rootClassName, children: content, ...root }) =>
            React.cloneElement(
              child,
              { ...root, className: cn(rootClassName, child.props.className) },
              content,
            )
          }
        >
          {child.props.children}
        </MantineButton>
      )
    }

    return (
      // Mantine defaults to type="button"; forms here rely on the native "submit".
      <MantineButton {...shared} type={type ?? 'submit'}>
        {children}
      </MantineButton>
    )
  },
)
Button.displayName = 'Button'
