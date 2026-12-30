'use client'

import * as React from 'react'
import { Paper, Table as MantineTable } from '@mantine/core'
import { cn } from './utils'

// Mantine's table (ADR 0015). The parts below only work inside `Table`.

export const Table = React.forwardRef<
  HTMLTableElement,
  React.TableHTMLAttributes<HTMLTableElement>
>((props, ref) => (
  <Paper
    radius="md"
    withBorder
    className="w-full overflow-x-auto border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900"
  >
    <MantineTable
      ref={ref}
      highlightOnHover
      horizontalSpacing="sm"
      verticalSpacing="sm"
      borderColor="light-dark(var(--mantine-color-gray-2), var(--mantine-color-dark-5))"
      {...props}
    />
  </Paper>
))
Table.displayName = 'Table'

export const TableHeader = React.forwardRef<
  HTMLTableSectionElement,
  React.HTMLAttributes<HTMLTableSectionElement>
>((props, ref) => <MantineTable.Thead ref={ref} {...props} />)
TableHeader.displayName = 'TableHeader'

export const TableBody = React.forwardRef<
  HTMLTableSectionElement,
  React.HTMLAttributes<HTMLTableSectionElement>
>((props, ref) => <MantineTable.Tbody ref={ref} {...props} />)
TableBody.displayName = 'TableBody'

export const TableRow = React.forwardRef<
  HTMLTableRowElement,
  React.HTMLAttributes<HTMLTableRowElement>
>((props, ref) => <MantineTable.Tr ref={ref} {...props} />)
TableRow.displayName = 'TableRow'

export const TableHead = React.forwardRef<
  HTMLTableCellElement,
  React.ThHTMLAttributes<HTMLTableCellElement>
>((props, ref) => <MantineTable.Th ref={ref} {...props} />)
TableHead.displayName = 'TableHead'

export const TableCell = React.forwardRef<
  HTMLTableCellElement,
  React.TdHTMLAttributes<HTMLTableCellElement>
>(({ className, ...props }, ref) => (
  <MantineTable.Td ref={ref} className={cn('align-middle', className)} {...props} />
))
TableCell.displayName = 'TableCell'
