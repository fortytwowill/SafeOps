'use client'

import {
  GeneratedText,
  GeneratedValue,
  useGeneratedValueTranslations,
  EnumLabel,
} from '@/i18n/generated'

import Link from 'next/link'
import { FileText } from 'lucide-react'
import {
  Badge,
  Button,
  Table,
  TableHeader,
  TableRow,
  TableHead,
  TableBody,
  TableCell,
} from '@beaconhs/ui'
import { RowSelectionButton, SelectVisibleRowsButton } from '@/components/row-selection-buttons'
import { SortTh } from '@/components/sortable-th'
import { ListCard, MobileCardList } from '@/components/list-card'
import { useRowSelection } from '@/lib/row-selection'
import { BulkTrainingRecordsBar } from './_bulk-bar'

export type TrainingRecordsTableRow = {
  id: string
  personId: string
  personFirstName: string
  personLastName: string
  personEmployeeNo: string | null
  courseId: string
  courseCode: string
  courseName: string
  completedOn: string | null
  expiresOn: string | null
  source: string
  daysToExpiry: number | null // negative = overdue, null = no expiry
  // A newer record exists for the same person + course (retrained since), so
  // this row is history — never flagged as expired/expiring.
  superseded: boolean
}

export function TrainingRecordsTable({
  rows,
  basePath,
  currentParams,
  sort,
  dir,
  canManage,
  canExport,
  canPrint,
}: {
  rows: TrainingRecordsTableRow[]
  basePath: string
  currentParams: Record<string, string | string[] | undefined>
  sort: string
  dir: 'asc' | 'desc'
  /** training.record.create — gates the bulk Renew/Revoke actions. */
  canManage: boolean
  /** training.read.all — gates the bulk CSV export. */
  canExport: boolean
  canPrint: boolean
}) {
  const tGeneratedValue = useGeneratedValueTranslations()
  // No bulk action available → no row selection at all (e.g. a self-only viewer
  // who can see their own records but neither manage nor bulk-export them).
  const bulkEnabled = canManage || canExport || canPrint
  const { selected, selectedIds, allSelected, toggleOne, toggleAll, clear } = useRowSelection(rows)

  const sortProps = { basePath, currentParams, sort, dir }

  return (
    <>
      {/* Phones: tappable cards. Credential downloads live on the record page. */}
      <MobileCardList>
        <GeneratedValue
          value={rows.map((r) => {
            const expiryClass =
              r.superseded || r.daysToExpiry === null
                ? 'text-slate-400'
                : r.daysToExpiry < 0
                  ? 'font-medium text-red-700 dark:text-red-400'
                  : r.daysToExpiry <= 30
                    ? 'font-medium text-amber-700 dark:text-amber-400'
                    : 'text-slate-500 dark:text-slate-400'
            return (
              <ListCard
                key={r.id}
                href={`/training/records/${r.id}`}
                leading={
                  bulkEnabled ? (
                    <RowSelectionButton
                      id={r.id}
                      selected={selected.has(r.id)}
                      onToggle={toggleOne}
                    />
                  ) : undefined
                }
                person={`${r.personLastName}, ${r.personFirstName}`}
                reference={r.courseCode}
                status={
                  r.superseded ? (
                    <Badge variant="secondary">
                      <GeneratedText id="m_1c93f6d8831de6" />
                    </Badge>
                  ) : r.daysToExpiry !== null && r.daysToExpiry < 0 ? (
                    <Badge variant="destructive">
                      <GeneratedText id="m_13f7150c94b182" />
                    </Badge>
                  ) : undefined
                }
                title={tGeneratedValue(r.courseName)}
                meta={
                  <>
                    <GeneratedValue value={r.personEmployeeNo ? `#${r.personEmployeeNo} · ` : ''} />
                    <span className={expiryClass}>
                      <GeneratedValue
                        value={
                          r.expiresOn ? (
                            <GeneratedText id="m_045cc1172f9f83" values={{ value0: r.expiresOn }} />
                          ) : (
                            <GeneratedText id="m_1bbc44c1ce26a7" />
                          )
                        }
                      />
                    </span>
                    <GeneratedValue
                      value={
                        r.completedOn ? (
                          <GeneratedText id="m_032eda6246da45" values={{ value0: r.completedOn }} />
                        ) : (
                          ''
                        )
                      }
                    />
                  </>
                }
              />
            )
          })}
        />
      </MobileCardList>

      {/* Tablet/desktop: full sortable table. */}
      <div className="hidden sm:block">
        <Table>
          <TableHeader>
            <TableRow>
              <GeneratedValue
                value={
                  bulkEnabled ? (
                    <TableHead className="w-8">
                      <SelectVisibleRowsButton allSelected={allSelected} onToggleAll={toggleAll} />
                    </TableHead>
                  ) : null
                }
              />
              <SortTh column="employee" {...sortProps}>
                <GeneratedText id="m_0d191facfeeb70" />
              </SortTh>
              <SortTh column="course" {...sortProps}>
                <GeneratedText id="m_14fc1e0739b60e" />
              </SortTh>
              <SortTh column="completed_on" {...sortProps}>
                <GeneratedText id="m_0ba7a5e1b2fa32" />
              </SortTh>
              <SortTh column="expires_on" {...sortProps}>
                <GeneratedText id="m_14f3858b0a9ad6" />
              </SortTh>
              <SortTh column="source" {...sortProps}>
                <GeneratedText id="m_1d05fa7a091a9b" />
              </SortTh>
              <TableHead className="text-right">
                <GeneratedText id="m_1894c01eeb4f73" />
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            <GeneratedValue
              value={rows.map((r) => {
                const isSelected = selected.has(r.id)
                const expiryClass =
                  r.superseded || r.daysToExpiry === null
                    ? 'text-slate-400'
                    : r.daysToExpiry < 0
                      ? 'text-red-700 dark:text-red-400 font-medium'
                      : r.daysToExpiry <= 30
                        ? 'text-amber-700 dark:text-amber-400 font-medium'
                        : 'text-slate-700 dark:text-slate-300'
                return (
                  <TableRow
                    key={r.id}
                    className={isSelected ? 'bg-teal-50/40 dark:bg-teal-500/10' : ''}
                  >
                    <GeneratedValue
                      value={
                        bulkEnabled ? (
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
                    <TableCell>
                      <Link
                        href={`/people/${r.personId}?tab=training` as any}
                        className="font-medium text-slate-900 hover:underline dark:text-slate-100"
                      >
                        <GeneratedValue value={r.personLastName} />,{' '}
                        <GeneratedValue value={r.personFirstName} />
                      </Link>
                      <GeneratedValue
                        value={
                          r.personEmployeeNo ? (
                            <div className="text-xs text-slate-500 dark:text-slate-400">
                              #<GeneratedValue value={r.personEmployeeNo} />
                            </div>
                          ) : null
                        }
                      />
                    </TableCell>
                    <TableCell>
                      <Link
                        href={`/training/records/${r.id}` as any}
                        className="text-slate-700 hover:underline dark:text-slate-300"
                      >
                        <span className="font-mono text-xs">
                          <GeneratedValue value={r.courseCode} />
                        </span>{' '}
                        · <GeneratedValue value={r.courseName} />
                      </Link>
                    </TableCell>
                    <TableCell className="text-slate-600 tabular-nums dark:text-slate-400">
                      <GeneratedValue value={r.completedOn ?? '—'} />
                    </TableCell>
                    <TableCell className={`tabular-nums ${expiryClass}`}>
                      <GeneratedValue
                        value={r.expiresOn ?? <GeneratedText id="m_1ab6ba88ce908e" />}
                      />
                      <GeneratedValue
                        value={
                          r.superseded ? (
                            <Badge variant="secondary" className="ml-2">
                              <GeneratedText id="m_1c93f6d8831de6" />
                            </Badge>
                          ) : r.daysToExpiry !== null && r.daysToExpiry < 0 ? (
                            <Badge variant="destructive" className="ml-2">
                              <GeneratedText id="m_13f7150c94b182" />
                            </Badge>
                          ) : null
                        }
                      />
                    </TableCell>
                    <TableCell className="text-xs text-slate-600 dark:text-slate-400">
                      <EnumLabel value={r.source} />
                    </TableCell>
                    <TableCell>
                      <div className="flex justify-end">
                        <Button asChild variant="ghost" size="sm">
                          <Link href={`/training/records/${r.id}?tab=outputs`}>
                            <FileText size={15} /> <GeneratedText id="m_1c586ede56112d" />
                          </Link>
                        </Button>
                      </div>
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
          bulkEnabled ? (
            <BulkTrainingRecordsBar
              selectedIds={selectedIds}
              onClear={clear}
              canManage={canManage}
              canExport={canExport}
              canPrint={canPrint}
            />
          ) : null
        }
      />
    </>
  )
}
