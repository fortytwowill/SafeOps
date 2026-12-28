import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import type { RequestContext } from '@beaconhs/tenant'
const auth = vi.hoisted(() => ({ context: null as RequestContext | null }))
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/auth', () => ({ requireRequestContext: async () => auth.context }))
vi.mock('@/lib/audit', () => ({ recordAudit: vi.fn(), recordAuditInTransaction: vi.fn() }))
import { eq } from 'drizzle-orm'
import { createClient, withTenant } from '@beaconhs/db'
import {
  formTemplates,
  hazidAssessmentTypeApps,
  hazidAssessmentTypePPE,
  hazidAssessmentTypeQuestions,
  hazidAssessmentTypes,
  tenants,
  tenantUsers,
  users,
} from '@beaconhs/db/schema'
import { recordAudit } from '@/lib/audit'
import * as actions from './_actions'

const url = process.env.DATABASE_URL,
  adminUrl = process.env.SUPERADMIN_DATABASE_URL
for (const value of [url, adminUrl]) {
  if (!value || !['localhost', '127.0.0.1'].includes(new URL(value).hostname))
    throw new Error('Type rows tests require an isolated localhost database')
}
const app = createClient({ url, max: 2 }),
  admin = createClient({ url: adminUrl, max: 2 })
const tenantId = randomUUID(),
  userId = randomUUID(),
  memberId = randomUUID()
const typeId = randomUUID(),
  otherId = randomUUID(),
  templateId = randomUUID(),
  rowId = randomUUID()

function signIn(...permissions: string[]) {
  auth.context = {
    tenantId,
    userId,
    membership: { id: memberId, displayName: 'Member' },
    personId: null,
    isSuperAdmin: false,
    permissions: new Set(permissions),
    scopes: [],
    timezone: 'UTC',
    locale: 'en',
    defaultLocale: 'en',
    db: (run: Parameters<RequestContext['db']>[0]) => withTenant(app.db, tenantId, run),
  } as unknown as RequestContext
}

beforeAll(async () => {
  await admin.db.insert(tenants).values({ id: tenantId, slug: tenantId, name: 'Type rows' })
  await admin.db.insert(users).values({ id: userId, name: 'M', email: `${userId}@example.test` })
  await admin.db.insert(tenantUsers).values({ id: memberId, tenantId, userId })
  await admin.db
    .insert(hazidAssessmentTypes)
    .values(
      [typeId, otherId].map((id) => ({ id, tenantId, name: id, style: 'task_based' as const })),
    )
  await admin.db
    .insert(formTemplates)
    .values({ id: templateId, tenantId, key: 'plan', name: 'Plan', status: 'published' })
  await admin.db
    .insert(hazidAssessmentTypePPE)
    .values({ id: rowId, tenantId, typeId: otherId, name: 'Kept', entityOrder: 7 })
  await admin.db.insert(hazidAssessmentTypeQuestions).values({
    id: rowId,
    tenantId,
    typeId: otherId,
    question: 'Kept',
    questionType: 'text',
    entityOrder: 7,
  })
  await admin.db.insert(hazidAssessmentTypeApps).values({
    id: rowId,
    tenantId,
    typeId: otherId,
    templateId,
    key: 'plan',
    label: 'Kept',
    entityOrder: 7,
  })
})
afterAll(async () => {
  try {
    await admin.db.delete(tenants).where(eq(tenants.id, tenantId))
    await admin.db.delete(users).where(eq(users.id, userId))
  } finally {
    await app.sql.end()
    await admin.sql.end()
  }
})

it('changes and audits only the rows of the named type', async () => {
  signIn('hazid.manage', 'admin.settings.manage')
  const wrong = { typeId, id: rowId }
  const ppe = { name: 'Changed', description: null, required: true }
  const question = {
    question: 'Changed',
    questionType: 'text' as const,
    answers: [],
    requiresYes: false,
  }
  const attached = {
    label: 'Changed',
    description: null,
    required: true,
    autoCreate: false,
    conditionQuestionId: null,
    conditionValue: null,
  }
  for (const run of [
    () => actions.updateTypePPE({ ...wrong, ...ppe }),
    () => actions.updateTypeQuestion({ ...wrong, ...question }),
    () => actions.updateTypeApp({ ...wrong, ...attached }),
    () => actions.deleteTypePPE(wrong),
    () => actions.deleteTypeQuestion(wrong),
    () => actions.deleteTypeApp(wrong),
  ])
    await expect(run()).rejects.toThrow('Item not found on this assessment type')
  expect(recordAudit).not.toHaveBeenCalled()

  const reorders = [actions.reorderTypePPE, actions.reorderTypeQuestions, actions.reorderTypeApps]
  const rows = async () => [
    ...(await admin.db
      .select()
      .from(hazidAssessmentTypePPE)
      .where(eq(hazidAssessmentTypePPE.id, rowId))),
    ...(await admin.db
      .select()
      .from(hazidAssessmentTypeQuestions)
      .where(eq(hazidAssessmentTypeQuestions.id, rowId))),
    ...(await admin.db
      .select()
      .from(hazidAssessmentTypeApps)
      .where(eq(hazidAssessmentTypeApps.id, rowId))),
  ]
  for (const reorder of reorders) {
    await reorder({ typeId, ids: [rowId] })
    await expect(
      reorder({ typeId, ids: Array.from({ length: 501 }, () => randomUUID()) }),
    ).rejects.toThrow('too many')
  }
  expect((await rows()).map((row) => row.entityOrder)).toEqual([7, 7, 7])
  for (const reorder of reorders) await reorder({ typeId: otherId, ids: [rowId] })
  expect((await rows()).map((row) => row.entityOrder)).toEqual([0, 0, 0])

  const right = { typeId: otherId, id: rowId }
  await actions.updateTypePPE({ ...right, ...ppe })
  await actions.updateTypeQuestion({ ...right, ...question })
  await actions.updateTypeApp({ ...right, ...attached })
  await actions.deleteTypePPE(right)
  await actions.deleteTypeQuestion(right)
  await actions.deleteTypeApp(right)
  expect(await rows()).toEqual([])
})
