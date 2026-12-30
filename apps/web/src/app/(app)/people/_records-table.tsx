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
import { BulkPeopleBar, type DepartmentOption, type GroupOption } from './_bulk-bar'

export type PeopleTableRow = {
  id: string
  firstName: string
  lastName: string
  personType: string
  employeeNo: string | null
  primaryTitleName: string | null
  departmentName: string | null
  locationName: string | null
  tradeName: string | null
  hireDate: string | null
  status: 'active' | 'inactive' | 'terminated'
}

export function PeopleRecordsTable({
  rows,
  groups,
  departments,
  basePath,
  currentParams,
  sort,
  dir,
  canManage,
  canExport,
}: {
  rows: PeopleTableRow[]
  groups: GroupOption[]
  departments: DepartmentOption[]
  basePath: string
  currentParams: Record<string, string | string[] | undefined>
  sort: string
  dir: 'asc' | 'desc'
  /** Viewer may run the bulk mutations (group / department / status). */
  canManage: boolean
  /** Viewer may export the selected rows to CSV. */
  canExport: boolean
}) {
  const tGeneratedValue = useGeneratedValueTranslations()
  // No bulk action is available to this viewer — skip the selection UI entirely.
  const canBulk = canManage || canExport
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
              href={`/people/${r.id}`}
              leading={
                canBulk ? (
                  <RowSelectionButton
                    id={r.id}
                    selected={selected.has(r.id)}
                    onToggle={toggleOne}
                  />
                ) : undefined
              }
              avatarName={`${r.lastName}, ${r.firstName}`}
              reference={r.employeeNo ?? undefined}
              status={
                <Badge
                  variant={
                    r.status === 'active'
                      ? 'success'
                      : r.status === 'inactive'
                        ? 'secondary'
                        : 'destructive'
                  }
                >
                  <EnumLabel value={r.status} /> · {r.personType}
                </Badge>
              }
              title={tGeneratedValue(`${r.lastName}, ${r.firstName}`)}
              meta={
                [
                  r.primaryTitleName,
                  r.departmentName,
                  r.locationName,
                  r.tradeName,
                  r.hireDate ? `Hired ${r.hireDate}` : null,
                ]
                  .filter(Boolean)
                  .join(' · ') || undefined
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
              <GeneratedValue
                value={
                  canBulk ? (
                    <TableHead className="w-8">
                      <SelectVisibleRowsButton allSelected={allSelected} onToggleAll={toggleAll} />
                    </TableHead>
                  ) : null
                }
              />
              <SortTh column="name" {...sortProps}>
                <GeneratedText id="m_02b18d5c7f6f2d" />
              </SortTh>
              <SortTh column="employee_no" {...sortProps}>
                <GeneratedText id="m_0230d1a18b5206" />
              </SortTh>
              <SortTh column="title" {...sortProps}>
                <GeneratedText id="m_1a4bbe2908d1a5" />
              </SortTh>
              <SortTh column="department" {...sortProps}>
                <GeneratedText id="m_1af68228b8305a" />
              </SortTh>
              <SortTh column="location" {...sortProps}>
                <GeneratedText id="m_055f11420b2da4" />
              </SortTh>
              <SortTh column="trade" {...sortProps}>
                <GeneratedText id="m_1f1e634a4380dc" />
              </SortTh>
              {canManage ? (
                <SortTh column="hire_date" {...sortProps}>
                  <GeneratedText id="m_1bd874d72669b8" />
                </SortTh>
              ) : null}
              <SortTh column="status" {...sortProps}>
                <GeneratedText id="m_0b9da892d6faf0" />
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
                        canBulk ? (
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
                        href={`/people/${r.id}` as any}
                        className="font-medium text-slate-900 hover:underline dark:text-slate-100"
                      >
                        <GeneratedValue value={r.lastName} />,{' '}
                        <GeneratedValue value={r.firstName} />
                      </Link>
                    </TableCell>
                    <TableCell className="text-slate-600 dark:text-slate-400">
                      <GeneratedValue value={r.employeeNo ?? '—'} />
                    </TableCell>
                    <TableCell className="text-slate-600 dark:text-slate-400">
                      <GeneratedValue value={r.primaryTitleName ?? '—'} />
                    </TableCell>
                    <TableCell className="text-slate-600 dark:text-slate-400">
                      <GeneratedValue value={r.departmentName ?? '—'} />
                    </TableCell>
                    <TableCell className="text-slate-600 dark:text-slate-400">
                      <GeneratedValue value={r.locationName ?? '—'} />
                    </TableCell>
                    <TableCell className="text-slate-600 dark:text-slate-400">
                      <GeneratedValue value={r.tradeName ?? '—'} />
                    </TableCell>
                    {canManage ? (
                      <TableCell className="text-slate-600 dark:text-slate-400">
                        <GeneratedValue value={r.hireDate ?? '—'} />
                      </TableCell>
                    ) : null}
                    <TableCell>
                      <Badge
                        variant={
                          r.status === 'active'
                            ? 'success'
                            : r.status === 'inactive'
                              ? 'secondary'
                              : 'destructive'
                        }
                      >
                        <EnumLabel value={r.status} /> · {r.personType}
                      </Badge>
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
          canBulk ? (
            <BulkPeopleBar
              selectedIds={selectedIds}
              onClear={clear}
              groups={groups}
              departments={departments}
              canManage={canManage}
              canExport={canExport}
            />
          ) : null
        }
      />
    </>
  )
}
