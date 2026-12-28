import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import type { RequestContext } from '@beaconhs/tenant'
const auth = vi.hoisted(() => ({ context: null as RequestContext | null }))
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/auth', () => ({ requireRequestContext: async () => auth.context }))
vi.mock('@/i18n/generated', () => ({
  GeneratedText: () => null,
  GeneratedValue: () => null,
  EnumLabel: () => null,
}))
vi.mock('@/i18n/generated.server', () => ({
  getGeneratedTranslations: async () => (key: string) => key,
  getGeneratedValueTranslations: async () => (key: string) => key,
  getEnumLabels: async () => (key: string) => key,
}))
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NOT_FOUND')
  },
  redirect: vi.fn(),
}))
vi.mock('@/lib/audit', () => ({
  recordAudit: vi.fn(),
  recentActivityForEntity: async () => [],
  recordAuditInTransaction: vi.fn(),
}))
import { eq } from 'drizzle-orm'
import { createClient, withTenant } from '@beaconhs/db'
import {
  equipmentItems,
  equipmentWorkOrders,
  tenants,
  tenantUsers,
  users,
} from '@beaconhs/db/schema'
import { WorkOrderDrawer } from './_panel'

const url = process.env.DATABASE_URL,
  adminUrl = process.env.SUPERADMIN_DATABASE_URL
for (const value of [url, adminUrl]) {
  if (!value || !['localhost', '127.0.0.1'].includes(new URL(value).hostname))
    throw new Error('Work order scope tests require an isolated localhost database')
}
const app = createClient({ url, max: 2 }),
  admin = createClient({ url: adminUrl, max: 2 })
const tenantId = randomUUID(),
  userId = randomUUID(),
  memberId = randomUUID()
const itemId = randomUUID(),
  mine = randomUUID(),
  theirs = randomUUID()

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
  await admin.db.insert(tenants).values({ id: tenantId, slug: tenantId, name: 'Work order scope' })
  await admin.db.insert(users).values({ id: userId, name: 'M', email: `${userId}@example.test` })
  await admin.db.insert(tenantUsers).values({ id: memberId, tenantId, userId })
  await admin.db.insert(equipmentItems).values({
    id: itemId,
    tenantId,
    name: 'Private lift',
    assetTag: 'A1',
    qrToken: itemId,
  })
  await admin.db.insert(equipmentWorkOrders).values(
    [mine, theirs].map((id) => ({
      id,
      tenantId,
      itemId,
      reference: id,
      summary: 'Repair',
      openedByTenantUserId: id === mine ? memberId : null,
    })),
  )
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

/** The server action of this name in a rendered tree, as the browser would receive it. */
function action(node: unknown, name: string): ((form: FormData) => Promise<void>) | undefined {
  if (typeof node === 'function') return node.name === name ? (node as never) : undefined
  if (!node || typeof node !== 'object') return undefined
  const children = Array.isArray(node)
    ? node
    : Object.values((node as { props?: object }).props ?? {})
  for (const child of children) {
    const found = action(child, name)
    if (found) return found
  }
  return undefined
}
const form = (values: Record<string, string>) => {
  const data = new FormData()
  for (const [key, value] of Object.entries(values)) data.set(key, value)
  return data
}

it('changes only a work order the caller can see', async () => {
  signIn('equipment.workorder.close', 'equipment.read.self')
  const drawer = await WorkOrderDrawer({
    params: Promise.resolve({ id: mine }),
    searchParams: Promise.resolve({ tab: 'action_taken' }),
  })
  const overview = await WorkOrderDrawer({
    params: Promise.resolve({ id: mine }),
    searchParams: Promise.resolve({ tab: 'status' }),
  })
  const row = async (id: string) => {
    const [found] = await admin.db
      .select()
      .from(equipmentWorkOrders)
      .where(eq(equipmentWorkOrders.id, id))
    return { status: found!.status, notes: found!.actionTaken }
  }
  const change = async (id: string) => {
    for (const [name, values] of [
      ['updateActionTaken', { actionTaken: 'Done' }],
      ['updateStatus', { status: 'in_progress' }],
    ] as const)
      await action([drawer, overview], name)!(form({ id, ...values })).catch(() => undefined)
    return row(id)
  }
  expect(await change(mine)).toEqual({ status: 'in_progress', notes: 'Done' })
  expect(await change(theirs)).toEqual({ status: 'open', notes: null })
})
