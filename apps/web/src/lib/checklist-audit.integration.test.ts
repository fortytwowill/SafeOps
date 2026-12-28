import { randomUUID } from 'node:crypto'
import { and, eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { createClient, withTenant } from '@beaconhs/db'
import {
  auditLog,
  inspectionBanks,
  inspectionTypes,
  ppeCriteriaBanks,
  ppeTypes,
  tenants,
  users,
} from '@beaconhs/db/schema'
import type { RequestContext } from '@beaconhs/tenant'

let ctx: RequestContext
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/auth', () => ({ requireRequestContext: async () => ctx }))
import * as inspectionBank from '@/app/(app)/inspections/banks/_actions'
import * as inspectionType from '@/app/(app)/inspections/types/_actions'
import * as ppeBank from '@/app/(app)/ppe/banks/_actions'
import * as ppeType from '@/app/(app)/ppe/types/[id]/_actions'

for (const url of [process.env.DATABASE_URL, process.env.SUPERADMIN_DATABASE_URL]) {
  if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname))
    throw new Error('This test requires an isolated localhost database')
}
const app = createClient({ url: process.env.DATABASE_URL })
const admin = createClient({ url: process.env.SUPERADMIN_DATABASE_URL })
const tenantId = randomUUID()
const userId = randomUUID()

beforeAll(async () => {
  ctx = {
    tenantId,
    userId,
    membership: null,
    isSuperAdmin: false,
    permissions: new Set(['inspections.manage', 'ppe.manage']),
    scopes: [],
    db: (run: Parameters<RequestContext['db']>[0]) => withTenant(app.db, tenantId, run),
  } as unknown as RequestContext
  await admin.db.insert(tenants).values({ id: tenantId, slug: tenantId, name: 'Checklists' })
  await admin.db.insert(users).values({ id: userId, name: 'U', email: `${userId}@example.com` })
})
afterAll(async () => {
  await admin.db.delete(tenants).where(eq(tenants.id, tenantId))
  await admin.db.delete(users).where(eq(users.id, userId))
  await Promise.all([app.sql.end(), admin.sql.end()])
})

const entries = (entityId: string) =>
  admin.db
    .select()
    .from(auditLog)
    .where(and(eq(auditLog.tenantId, tenantId), eq(auditLog.entityId, entityId)))

const types = [
  {
    name: 'inspection type',
    create: async (name: string) =>
      (await admin.db.insert(inspectionTypes).values({ tenantId, name }).returning())[0]!.id,
    actions: inspectionType,
    question: 'text',
  },
  {
    name: 'PPE type',
    create: async (name: string) =>
      (await admin.db.insert(ppeTypes).values({ tenantId, name }).returning())[0]!.id,
    actions: ppeType,
    question: 'question',
  },
]

describe.each(types)('$name checklist', ({ create, actions, question }) => {
  const act = actions as unknown as Record<string, (input: object) => Promise<{ id: string }>>
  const kind = 'pre_use'

  it('records every change to its sections and questions', async () => {
    const typeId = await create('Audited')
    const { id: group } = await act.addTypeGroup!({ typeId, kind, label: 'Old' })
    const { id } = await act.addTypeCriterion!({ typeId, kind, groupId: group, [question]: 'Was' })
    const before = (await entries(typeId)).length
    const changed = async (name: string, input: object) => {
      const seen = new Set((await entries(typeId)).map((entry) => entry.id))
      await act[name]!({ typeId, kind, ...input })
      const added = (await entries(typeId)).filter((entry) => !seen.has(entry.id))
      expect(added, name).toHaveLength(1)
      return added[0]!
    }
    expect(before).toBe(2)
    expect(await changed('renameTypeGroup', { id: group, label: 'New' })).toMatchObject({
      before: { label: 'Old' },
      after: { label: 'New' },
    })
    expect(
      await changed('updateTypeCriterion', { id, [question]: 'Now', requiresPhoto: true }),
    ).toMatchObject({
      before: { [question]: 'Was', requiresPhoto: false },
      after: { [question]: 'Now', requiresPhoto: true },
    })
    await changed('reorderTypeCriteria', { groupId: group, ids: [id] })
    await changed('reorderTypeGroups', { ids: [group] })
    await changed('deleteTypeCriterion', { id })
    await changed('deleteTypeGroup', { id: group })
  })

  it('does not change another type under the name of this one', async () => {
    const mine = await create('Mine')
    const other = await create('Other')
    const { id: group } = await act.addTypeGroup!({ typeId: other, kind, label: 'Theirs' })
    const { id } = await act.addTypeCriterion!({
      typeId: other,
      kind,
      groupId: group,
      [question]: 'Theirs',
    })
    for (const [name, input] of [
      ['renameTypeGroup', { id: group, label: 'x' }],
      ['deleteTypeGroup', { id: group }],
      ['addTypeCriterion', { groupId: group, [question]: 'x' }],
      ['updateTypeCriterion', { id, [question]: 'x' }],
      ['reorderTypeCriteria', { groupId: group, ids: [id] }],
      ['deleteTypeCriterion', { id }],
    ] as const) {
      await expect(act[name]!({ typeId: mine, kind, ...input }), name).rejects.toThrow('not found')
    }
    // Records that are not of this type stay as they are, so there is nothing to report.
    await act.reorderTypeGroups!({ typeId: mine, kind, ids: [group] })
    await act.reorderTypeCriteria!({ typeId: mine, kind, groupId: null, ids: [id] })
    expect(await entries(mine)).toHaveLength(0)
    await act.deleteTypeCriterion!({ typeId: other, id })
  })
})

describe.each([
  {
    name: 'inspection bank',
    create: async (name: string) =>
      (await admin.db.insert(inspectionBanks).values({ tenantId, name }).returning())[0]!.id,
    actions: inspectionBank,
    question: 'text',
  },
  {
    name: 'PPE bank',
    create: async (name: string) =>
      (await admin.db.insert(ppeCriteriaBanks).values({ tenantId, name }).returning())[0]!.id,
    actions: ppeBank,
    question: 'question',
  },
])('$name', ({ create, actions, question }) => {
  const act = actions as unknown as Record<string, (input: object) => Promise<{ id: string }>>

  it('records question edits and reorders under the bank they belong to', async () => {
    const bankId = await create('Audited')
    const other = await create('Other')
    const { id } = await act.addBankCriterion!({ bankId, [question]: 'Was' })
    await act.updateBankCriterion!({ bankId, id, [question]: 'Now' })
    await act.reorderBankCriteria!({ bankId, ids: [id, randomUUID()] })
    const log = await entries(bankId)
    expect(log).toHaveLength(3)
    expect(log).toContainEqual(
      expect.objectContaining({ before: { [question]: 'Was' }, after: { [question]: 'Now' } }),
    )
    expect(log).toContainEqual(expect.objectContaining({ after: { criterionIds: [id] } }))
    await act.reorderBankCriteria!({ bankId: other, ids: [id] })
    expect(await entries(other)).toHaveLength(0)
    for (const name of ['updateBankCriterion', 'deleteBankCriterion']) {
      await expect(act[name]!({ bankId: other, id, [question]: 'x' }), name).rejects.toThrow(
        'not found',
      )
    }
  })
})
