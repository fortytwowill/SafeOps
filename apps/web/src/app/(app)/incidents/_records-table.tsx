'use client'

import { Table, TableHeader, TableRow, TableHead, TableBody, TableCell } from '@beaconhs/ui'

import {
  GeneratedText,
  GeneratedValue,
  useGeneratedValueTranslations,
  EnumLabel,
  useEnumLabel,
} from '@/i18n/generated'

import Link from 'next/link'
import { RowSelectionButton, SelectVisibleRowsButton } from '@/components/row-selection-buttons'
import { SortTh } from '@/components/sortable-th'
import { ListCard, MobileCardList } from '@/components/list-card'
import { useRowSelection } from '@/lib/row-selection'
import { SeverityBadge, StatusBadge } from './_badges'
import { BulkIncidentsBar, type IncidentClassificationOption } from './_bulk-bar'

export type IncidentsTableRow = {
  id: string
  reference: string
  /** Occurrence date, formatted in the tenant's timezone. */
  occurredOn: string
  type: string
  severity: string
  status: string
  title: string
  siteName: string | null
  locked: boolean
  isDraft: boolean
  involved: string[]
}

export function IncidentsRecordsTable({
  rows,
  classifications,
  canUpdate,
  canArchive,
  canExport,
  basePath,
  currentParams,
  sort,
  dir,
}: {
  rows: IncidentsTableRow[]
  classifications: IncidentClassificationOption[]
  /** Set classification changes rows — hidden without incidents.update. */
  canUpdate: boolean
  /** Archive deletes rows — hidden without a delete right. */
  canArchive: boolean
  /** Bulk CSV export needs admin.data.export — hidden without it. */
  canExport: boolean
  basePath: string
  currentParams: Record<string, string | string[] | undefined>
  sort: string
  dir: 'asc' | 'desc'
}) {
  const tEnum = useEnumLabel()
  const tGeneratedValue = useGeneratedValueTranslations()
  // No permitted bulk action → no selection UI at all.
  const selectable = canUpdate || canArchive || canExport
  const { selected, selectedIds, allSelected, toggleOne, toggleAll, clear } = useRowSelection(rows)

  const sortProps = { basePath, currentParams, sort, dir }

  return (
    <>
      {/* Phones: tappable cards (bulk-select via the leading checkbox). */}
      <MobileCardList>
        <GeneratedValue
          value={rows.map((r) => (
            <ListCard
              key={r.id}
              href={`/incidents/${r.id}`}
              leading={
                selectable ? (
                  <RowSelectionButton
                    id={r.id}
                    selected={selected.has(r.id)}
                    onToggle={toggleOne}
                  />
                ) : undefined
              }
              person={
                r.involved.length
                  ? r.involved[0] + (r.involved.length > 1 ? ` +${r.involved.length - 1}` : '')
                  : undefined
              }
              avatarName={r.involved[0]}
              reference={r.reference}
              status={<StatusBadge status={r.status} isDraft={r.isDraft} />}
              title={tGeneratedValue(r.title)}
              meta={`${r.occurredOn} · ${tEnum(r.type)}${r.siteName ? ` · ${r.siteName}` : ''}`}
              footer={<SeverityBadge severity={r.severity} />}
            />
          ))}
        />
      </MobileCardList>

      {/* Tablet/desktop: full sortable table. */}
      <div className="hidden sm:block">
        <Table>
          <TableHeader>
            <TableRow>
              <GeneratedValue
                value={
                  selectable ? (
                    <TableHead className="w-8">
                      <SelectVisibleRowsButton allSelected={allSelected} onToggleAll={toggleAll} />
                    </TableHead>
                  ) : null
                }
              />
              <SortTh column="reference" {...sortProps}>
                <GeneratedText id="m_036b564bb88dfe" />
              </SortTh>
              <SortTh column="occurred_at" {...sortProps}>
                <GeneratedText id="m_14a5e97535a15a" />
              </SortTh>
              <SortTh column="type" {...sortProps}>
                <GeneratedText id="m_074ba2f160c506" />
              </SortTh>
              <SortTh column="severity" {...sortProps}>
                <GeneratedText id="m_168b365cc671bf" />
              </SortTh>
              <SortTh column="status" {...sortProps}>
                <GeneratedText id="m_0b9da892d6faf0" />
              </SortTh>
              <SortTh column="title" {...sortProps}>
                <GeneratedText id="m_0decefd558c355" />
              </SortTh>
              <SortTh column="site" {...sortProps}>
                <GeneratedText id="m_020146dd3d3d5a" />
              </SortTh>
            </TableRow>
          </TableHeader>
          <TableBody>
            <GeneratedValue
              value={rows.map((r) => {
                const isSelected = selected.has(r.id)
                return (
                  <TableRow
                    key={r.id}
                    className={isSelected ? 'bg-teal-50/40 dark:bg-teal-500/10' : ''}
                  >
                    <GeneratedValue
                      value={
                        selectable ? (
                          <TableCell className="w-8">
                            <RowSelectionButton
                              id={r.id}
                              selected={isSelected}
                              onToggle={toggleOne}
                            />
                          </TableCell>
                        ) : null
                      }
                    />
                    <TableCell className="font-mono text-xs text-slate-600 dark:text-slate-400">
                      <Link href={`/incidents/${r.id}` as any} className="hover:underline">
                        <GeneratedValue value={r.reference} />
                      </Link>
                    </TableCell>
                    <TableCell className="text-slate-600 dark:text-slate-400">
                      <GeneratedValue value={r.occurredOn} />
                    </TableCell>
                    <TableCell className="text-slate-600 dark:text-slate-400">
                      <EnumLabel value={r.type} />
                    </TableCell>
                    <TableCell>
                      <SeverityBadge severity={r.severity} />
                    </TableCell>
                    <TableCell>
                      <StatusBadge status={r.status} isDraft={r.isDraft} />
                    </TableCell>
                    <TableCell>
                      <Link
                        href={`/incidents/${r.id}` as any}
                        className="font-medium text-slate-900 hover:underline dark:text-slate-100"
                      >
                        <GeneratedValue value={r.title} />
                      </Link>
                    </TableCell>
                    <TableCell className="text-slate-600 dark:text-slate-400">
                      <GeneratedValue value={r.siteName ?? '—'} />
                    </TableCell>
                  </TableRow>
                )
              })}
            />
          </TableBody>
        </Table>
      </div>
      <GeneratedValue
        value={
          selectable ? (
            <BulkIncidentsBar
              selectedIds={selectedIds}
              onClear={clear}
              classifications={classifications}
              canUpdate={canUpdate}
              canArchive={canArchive}
              canExport={canExport}
            />
          ) : null
        }
      />
    </>
  )
}
