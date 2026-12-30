import * as React from 'react'
import { Skeleton as MantineSkeleton } from '@mantine/core'
import { cn } from './utils'

/** Mantine's pulsing placeholder. Mantine does not stop it for reduced motion. */
export function Skeleton({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <MantineSkeleton className={cn('motion-reduce:after:animate-none', className)} {...props} />
  )
}
