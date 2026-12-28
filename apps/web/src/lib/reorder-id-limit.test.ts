import { randomUUID } from 'node:crypto'
import { beforeEach, expect, it, vi } from 'vitest'

const updates = vi.hoisted(() => vi.fn())
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/module-admin/guard', () => ({ assertCanManageModule: vi.fn() }))
vi.mock('@/lib/audit', () => ({ recordAudit: vi.fn(), recordAuditInTransaction: vi.fn() }))
vi.mock('@/lib/auth', () => ({
  requireRequestContext: async () => ({
    db: (run: (tx: unknown) => unknown) =>
      run({
        update: () => ({
          set: () => ({
            where: () => {
              updates()
              return { returning: async () => [] }
            },
          }),
        }),
      }),
  }),
}))
import * as equipment from '@/app/(app)/equipment/inspection-types/_actions'
import * as inspections from '@/app/(app)/inspections/types/_actions'
import * as inspectionBanks from '@/app/(app)/inspections/banks/_actions'
import * as ppe from '@/app/(app)/ppe/types/[id]/_actions'
import * as ppeBanks from '@/app/(app)/ppe/banks/_actions'

beforeEach(() => updates.mockClear())

it.each<[string, (ids: string[]) => Promise<void>]>([
  ['equipment sections', (ids) => equipment.reorderTypeGroups({ typeId: 't', ids })],
  [
    'equipment criteria',
    (ids) => equipment.reorderTypeCriteria({ typeId: 't', groupId: null, ids }),
  ],
  ['inspection sections', (ids) => inspections.reorderTypeGroups({ typeId: 't', ids })],
  [
    'inspection criteria',
    (ids) => inspections.reorderTypeCriteria({ typeId: 't', groupId: null, ids }),
  ],
  ['inspection bank', (ids) => inspectionBanks.reorderBankCriteria({ bankId: 'b', ids })],
  ['PPE sections', (ids) => ppe.reorderTypeGroups({ typeId: 't', kind: 'k', ids })],
  ['PPE criteria', (ids) => ppe.reorderTypeCriteria({ typeId: 't', groupId: null, ids })],
  ['PPE bank', (ids) => ppeBanks.reorderBankCriteria({ bankId: 'b', ids })],
])('bounds a reorder of %s', async (_, reorder) => {
  const id = randomUUID()
  await expect(reorder([id, id])).rejects.toThrow('duplicate')
  await expect(reorder(Array.from({ length: 501 }, () => randomUUID()))).rejects.toThrow('too many')
  expect(updates).not.toHaveBeenCalled()
  await reorder([id, randomUUID()])
  expect(updates).toHaveBeenCalledTimes(2)
})
