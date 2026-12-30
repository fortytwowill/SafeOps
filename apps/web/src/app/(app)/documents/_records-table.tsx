'use client'

import {
  GeneratedText,
  GeneratedValue,
  useGeneratedValueTranslations,
  EnumLabel,
} from '@/i18n/generated'

import Link from 'next/link'
import { Badge, Table, TableHeader, TableRow, TableHead, TableBody, TableCell } from '@beaconhs/ui'
import { RowSelectionButton, SelectVisibleRowsButton } from '@/components/row-selection-buttons'
import { SortTh } from '@/components/sortable-th'
import { ListCard, MobileCardList } from '@/components/list-card'
import { useRowSelection } from '@/lib/row-selection'
import { BulkDocumentsBar, type DocumentBookOption } from './_bulk-bar'

export type DocumentsTableRow = {
  id: string
  title: string
  category: string | null
  type: { name: string; color: string | null } | null
  status: 'draft' | 'published' | 'archived' | 'under_review'
  nextReviewOn: string | null
}

export function DocumentsRecordsTable({
  rows,
  books,
  basePath,
  currentParams,
  sort,
  dir,
}: {
  rows: DocumentsTableRow[]
  books: DocumentBookOption[]
  basePath: string
  currentParams: Record<string, string | string[] | undefined>
  sort: string
  dir: 'asc' | 'desc'
}) {
  const tGeneratedValue = useGeneratedValueTranslations()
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
              href={`/documents/${r.id}`}
              leading={
                <RowSelectionButton id={r.id} selected={selected.has(r.id)} onToggle={toggleOne} />
              }
              status={
                <Badge variant={r.status === 'published' ? 'success' : 'secondary'}>
                  <EnumLabel value={r.status} />
                </Badge>
              }
              title={tGeneratedValue(r.title)}
              meta={
                [r.category, r.nextReviewOn ? `Review ${r.nextReviewOn}` : null]
                  .filter(Boolean)
                  .join(' · ') || undefined
              }
              footer={
                r.type ? (
                  <span
                    className="inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium"
                    style={
                      r.type.color
                        ? { backgroundColor: `${r.type.color}1a`, color: r.type.color }
                        : { backgroundColor: '#f1f5f9', color: '#475569' }
                    }
                  >
                    <GeneratedValue
                      value={
                        r.type.color ? (
                          <span
                            className="h-2 w-2 rounded-full"
                            style={{ backgroundColor: r.type.color }}
                          />
                        ) : null
                      }
                    />
                    <GeneratedValue value={r.type.name} />
                  </span>
                ) : null
              }
            />
          ))}
        />
      </MobileCardList>

      {/* Tablet/desktop: full sortable table. */}
      <div className="hidden sm:block">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-8">
                <SelectVisibleRowsButton allSelected={allSelected} onToggleAll={toggleAll} />
              </TableHead>
              <SortTh column="title" {...sortProps}>
                <GeneratedText id="m_0decefd558c355" />
              </SortTh>
              <SortTh column="category" {...sortProps}>
                <GeneratedText id="m_108b41637f364f" />
              </SortTh>
              <TableHead>
                <GeneratedText id="m_074ba2f160c506" />
              </TableHead>
              <SortTh column="status" {...sortProps}>
                <GeneratedText id="m_0b9da892d6faf0" />
              </SortTh>
              <SortTh column="next_review_on" {...sortProps}>
                <GeneratedText id="m_146d385340eb4f" />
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
                    <TableCell className="w-8">
                      <RowSelectionButton id={r.id} selected={isSelected} onToggle={toggleOne} />
                    </TableCell>
                    <TableCell>
                      <Link
                        href={`/documents/${r.id}` as any}
                        className="font-medium text-slate-900 hover:underline dark:text-slate-100"
                      >
                        <GeneratedValue value={r.title} />
                      </Link>
                    </TableCell>
                    <TableCell className="text-slate-600 dark:text-slate-400">
                      <GeneratedValue value={r.category ?? '—'} />
                    </TableCell>
                    <TableCell>
                      <GeneratedValue
                        value={
                          r.type ? (
                            <span
                              className="inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium"
                              style={
                                r.type.color
                                  ? { backgroundColor: `${r.type.color}1a`, color: r.type.color }
                                  : { backgroundColor: '#f1f5f9', color: '#475569' }
                              }
                            >
                              <GeneratedValue
                                value={
                                  r.type.color ? (
                                    <span
                                      className="h-2 w-2 rounded-full"
                                      style={{ backgroundColor: r.type.color }}
                                    />
                                  ) : null
                                }
                              />
                              <GeneratedValue value={r.type.name} />
                            </span>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )
                        }
                      />
                    </TableCell>
                    <TableCell>
                      <Badge variant={r.status === 'published' ? 'success' : 'secondary'}>
                        <EnumLabel value={r.status} />
                      </Badge>
                    </TableCell>
                    <TableCell className="text-slate-600 dark:text-slate-400">
                      <GeneratedValue value={r.nextReviewOn ?? '—'} />
                    </TableCell>
                  </TableRow>
                )
              })}
            />
          </TableBody>
        </Table>
      </div>
      <BulkDocumentsBar selectedIds={selectedIds} onClear={clear} books={books} />
    </>
  )
}
