'use client'

import * as React from 'react'
import { EmptyState as MantineEmptyState } from '@mantine/core'
import { useUiText } from './text-context'
import { cn } from './utils'

export function EmptyState({
  icon,
  title,
  description,
  action,
  className,
}: {
  icon?: React.ReactNode
  title: string
  description?: string
  action?: React.ReactNode
  className?: string
}) {
  const t = useUiText()
  return (
    <MantineEmptyState
      icon={icon}
      className={cn('px-8 py-14', className)}
      classNames={{ description: 'max-w-md' }}
    >
      <MantineEmptyState.Title order={3}>{t(title)}</MantineEmptyState.Title>
      {description ? (
        <MantineEmptyState.Description>{t(description)}</MantineEmptyState.Description>
      ) : null}
      {action}
    </MantineEmptyState>
  )
}
