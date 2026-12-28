import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import type { RequestContext } from '@beaconhs/tenant'
const auth = vi.hoisted(() => ({ context: null as RequestContext | null }))
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/auth', () => ({ requireRequestContext: async () => auth.context }))
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NOT_FOUND')
  },
  redirect: vi.fn(),
}))
vi.mock('@/lib/audit', () => ({ recordAudit: vi.fn(), recordAuditInTransaction: vi.fn() }))
import { eq } from 'drizzle-orm'
import { createClient, withTenant } from '@beaconhs/db'
import {
  hazidAssessments,
  hazidAssessmentTypes,
  people,
  personGroupMemberships,
  personGroups,
  tenants,
  tenantUsers,
  users,
} from '@beaconhs/db/schema'
import { startAssessment } from './_actions'
import { hazardAssessmentRecordSaver } from './_record-edits'

const url = process.env.DATABASE_URL,
  adminUrl = process.env.SUPERADMIN_DATABASE_URL
for (const value of [url, adminUrl]) {
  if (!value || !['localhost', '127.0.0.1'].includes(new URL(value).hostname))
    throw new Error('Assessment types tests require an isolated localhost database')
}
const app = createClient({ url, max: 2 }),
  admin = createClient({ url: adminUrl, max: 2 })
const tenantId = randomUUID(),
  userId = randomUUID(),
  memberId = randomUUID()
const personId = randomUUID(),
  mine = randomUUID(),
  theirs = randomUUID(),
  open = randomUUID(),
  allowed = randomUUID(),
  limited = randomUUID(),
  removed = randomUUID()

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
  await admin.db.insert(tenants).values({ id: tenantId, slug: tenantId, name: 'Assessment types' })
  await admin.db.insert(users).values({ id: userId, name: 'M', email: `${userId}@example.test` })
  await admin.db.insert(tenantUsers).values({ id: memberId, tenantId, userId })
  await admin.db
    .insert(people)
    .values({ id: personId, tenantId, userId, firstName: 'A', lastName: 'B' })
  await admin.db
    .insert(personGroups)
    .values([mine, theirs].map((id) => ({ id, tenantId, name: id })))
  await admin.db.insert(personGroupMemberships).values({ tenantId, groupId: mine, personId })
  await admin.db.insert(hazidAssessmentTypes).values([
    { id: open, tenantId, name: 'Open', style: 'task_based' },
    { id: allowed, tenantId, name: 'Allowed', style: 'task_based', availableToGroupIds: [mine] },
    { id: limited, tenantId, name: 'Limited', style: 'task_based', availableToGroupIds: [theirs] },
    { id: removed, tenantId, name: 'Removed', style: 'task_based', deletedAt: new Date() },
  ])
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

it('starts and retypes assessments only with a live type offered to the person', async () => {
  signIn('hazid.create', 'hazid.read.all', 'hazid.update')
  const start = (assessmentTypeId: string) => {
    const data = new FormData()
    data.set('assessmentTypeId', assessmentTypeId)
    return startAssessment(data)
  }
  await start(open)
  await start(allowed)
  await expect(start(limited)).rejects.toThrow('Choose an available assessment type')
  await expect(start(removed)).rejects.toThrow('Choose an available assessment type')
  const rows = await admin.db
    .select()
    .from(hazidAssessments)
    .where(eq(hazidAssessments.tenantId, tenantId))
  expect(rows.map((row) => row.assessmentTypeId).sort()).toEqual([open, allowed].sort())

  const { id } = rows.find((row) => row.assessmentTypeId === open)!
  const retype = (value: string, base: string) =>
    hazardAssessmentRecordSaver(auth.context!, id, [{ fieldId: 'assessmentTypeId', value, base }])
  const refused = { rejected: [{ fieldId: 'assessmentTypeId' }] }
  expect(await retype(limited, open)).toMatchObject(refused)
  expect(await retype(removed, open)).toMatchObject(refused)
  expect(await retype(allowed, open)).toMatchObject({ rejected: [] })
})
