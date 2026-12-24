import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { RequestContext } from '@beaconhs/tenant'
const auth = vi.hoisted(() => ({ context: null as RequestContext | null }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/auth', () => ({ requireRequestContext: async () => auth.context }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('not found')
  },
  redirect: (href: string) => {
    throw new Error(`redirect ${href}`)
  },
}))
vi.mock('@/lib/module-pdf', () => ({ renderModulePdfResponse: async () => new Response('pdf') }))
vi.mock('@/i18n/generated.server', () => ({
  getGeneratedTranslations: async () => (key: string) => key,
  getGeneratedValueTranslations: async () => (value: unknown) => value,
  getEnumLabels: async () => (value: string) => value,
}))
import { and, count, eq, isNull } from 'drizzle-orm'
import { createClient, withTenant } from '@beaconhs/db'
import {
  people,
  ppeInspections,
  ppeIssueReports,
  ppeItems,
  ppeTypes,
  tenants,
  tenantUsers,
  users,
} from '@beaconhs/db/schema'
import PpeDetailPage from '@/app/(app)/ppe/[id]/page'
import { GET as issuePdf } from '@/app/(app)/ppe/[id]/issues/[issueId]/pdf/route'
import { GET as inspectionPdf } from '@/app/(app)/ppe/inspections/[inspectionId]/pdf/route'
import { ppeRegisterQuery } from './ppe-register-query'
import { canSeeAllPpe, canSeePersonPpe, ppeItemScopeWhere } from './ppe-visibility'

const url = process.env.DATABASE_URL,
  adminUrl = process.env.SUPERADMIN_DATABASE_URL
for (const value of [url, adminUrl]) {
  if (!value || !['localhost', '127.0.0.1'].includes(new URL(value).hostname))
    throw new Error('PPE visibility tests require an isolated localhost database')
}
const app = createClient({ url, max: 4 }),
  admin = createClient({ url: adminUrl, max: 2 })
const tenantId = randomUUID(),
  userId = randomUUID(),
  memberId = randomUUID(),
  me = randomUUID(),
  colleague = randomUUID(),
  typeId = randomUUID()
const item = { mine: randomUUID(), theirs: randomUUID(), stock: randomUUID() }
const inspection = { mine: randomUUID(), theirs: randomUUID(), recordedByMe: randomUUID() }
const submitted = { result: 'pass' as const, inspectedOn: '2026-01-05' }
const report = { mine: randomUUID(), theirs: randomUUID() }

function signIn(permissions: string[], personId: string | null = me): RequestContext {
  auth.context = {
    tenantId,
    userId,
    membership: { id: memberId, displayName: 'Worker' },
    personId,
    isSuperAdmin: false,
    permissions: new Set(permissions),
    scopes: [],
    timezone: 'America/Toronto',
    locale: 'en',
    defaultLocale: 'en',
    enabledLocales: ['en'],
    localeOverride: null,
    db: (run) => withTenant(app.db, tenantId, run),
  }
  return auth.context
}
const register = (ctx: RequestContext, sp: Record<string, string> = {}) =>
  ctx.db(async (tx) =>
    (
      await tx
        .select({ id: ppeItems.id })
        .from(ppeItems)
        .innerJoin(ppeTypes, eq(ppeTypes.id, ppeItems.typeId))
        .leftJoin(people, eq(people.id, ppeItems.currentHolderPersonId))
        .where(ppeRegisterQuery(ctx, sp).where)
    )
      .map((row) => row.id)
      .sort(),
  )
const totals = (ctx: RequestContext) =>
  ctx.db(async (tx) =>
    Object.fromEntries(
      (
        await tx
          .select({ status: ppeItems.status, c: count() })
          .from(ppeItems)
          .where(and(isNull(ppeItems.deletedAt), ppeItemScopeWhere(ctx)))
          .groupBy(ppeItems.status)
      ).map((row) => [row.status, Number(row.c)]),
    ),
  )
const detail = (id: string) =>
  PpeDetailPage({ params: Promise.resolve({ id }), searchParams: Promise.resolve({}) })
const printInspection = (inspectionId: string) =>
  inspectionPdf(new Request('http://localhost/pdf'), { params: Promise.resolve({ inspectionId }) })
const printIssue = (id: string, issueId: string) =>
  issuePdf(new Request('http://localhost/pdf'), { params: Promise.resolve({ id, issueId }) })

beforeAll(async () => {
  await admin.db.insert(tenants).values({ id: tenantId, slug: tenantId, name: 'PPE' })
  await admin.db.insert(users).values({ id: userId, name: 'W', email: `${userId}@example.test` })
  await admin.db.insert(tenantUsers).values({ id: memberId, tenantId, userId })
  await admin.db.insert(people).values([
    { id: me, tenantId, firstName: 'Wes', lastName: 'Worker', userId },
    { id: colleague, tenantId, firstName: 'Cole', lastName: 'League' },
  ])
  await admin.db
    .insert(ppeTypes)
    .values({ id: typeId, tenantId, name: 'Harness', category: 'fall_protection' })
  await admin.db.insert(ppeItems).values([
    { id: item.mine, tenantId, typeId, status: 'issued', currentHolderPersonId: me },
    { id: item.theirs, tenantId, typeId, status: 'issued', currentHolderPersonId: colleague },
    { id: item.stock, tenantId, typeId, status: 'in_stock' },
  ])
  await admin.db.insert(ppeInspections).values([
    { id: inspection.mine, tenantId, typeId, itemId: item.mine, kind: 'pre_use', ...submitted },
    { id: inspection.theirs, tenantId, typeId, itemId: item.theirs, kind: 'pre_use', ...submitted },
    {
      id: inspection.recordedByMe,
      tenantId,
      typeId,
      itemId: item.theirs,
      kind: 'pre_use',
      ...submitted,
      inspectedByTenantUserId: memberId,
    },
  ])
  await admin.db.insert(ppeIssueReports).values([
    { id: report.mine, tenantId, itemId: item.mine, description: 'Worn strap', source: 'manual' },
    { id: report.theirs, tenantId, itemId: item.theirs, description: 'Torn', source: 'manual' },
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

describe('PPE visibility', () => {
  it.each(['ppe.read.all', 'ppe.manage', 'ppe.issue', 'ppe.return', 'ppe.inspect'])(
    '%s opens the whole register',
    async (permission) => {
      const ctx = signIn([permission])
      expect(canSeeAllPpe(ctx)).toBe(true)
      expect(await register(ctx)).toEqual(Object.values(item).sort())
      expect(await totals(ctx)).toEqual({ issued: 2, in_stock: 1 })
      await expect(detail(item.theirs)).resolves.toBeTruthy()
    },
  )

  it('shows a member only the PPE they hold, in the list and the totals', async () => {
    const ctx = signIn(['documents.read'])
    expect(canSeeAllPpe(ctx)).toBe(false)
    expect(await register(ctx)).toEqual([item.mine])
    expect(await register(ctx, { status: 'all' })).toEqual([item.mine])
    expect(await register(ctx, { holder: colleague })).toEqual([])
    expect(await totals(ctx)).toEqual({ issued: 1 })
  })

  it('shows nothing to an account without a person record', async () => {
    const ctx = signIn([], null)
    expect(await register(ctx)).toEqual([])
    expect(await totals(ctx)).toEqual({})
  })

  it('answers not found for an item the member does not hold', async () => {
    signIn([])
    await expect(detail(item.mine)).resolves.toBeTruthy()
    await expect(detail(item.theirs)).rejects.toThrow('not found')
    await expect(detail(item.stock)).rejects.toThrow('not found')
  })

  it('prints only inspections the member recorded or that belong to their PPE', async () => {
    signIn([])
    expect((await printInspection(inspection.mine)).status).toBe(200)
    expect((await printInspection(inspection.recordedByMe)).status).toBe(200)
    expect((await printInspection(inspection.theirs)).status).toBe(404)
    signIn(['ppe.read.all'])
    expect((await printInspection(inspection.theirs)).status).toBe(200)
  })

  it('prints only issue reports about PPE the member holds', async () => {
    signIn([])
    expect((await printIssue(item.mine, report.mine)).status).toBe(200)
    expect((await printIssue(item.theirs, report.theirs)).status).toBe(404)
    signIn(['ppe.manage'])
    expect((await printIssue(item.theirs, report.theirs)).status).toBe(200)
  })

  it('shows a profile’s PPE to that person and to register readers', () => {
    expect(canSeePersonPpe(signIn([]), me)).toBe(true)
    expect(canSeePersonPpe(signIn([]), colleague)).toBe(false)
    expect(canSeePersonPpe(signIn(['ppe.issue']), colleague)).toBe(true)
  })
})
