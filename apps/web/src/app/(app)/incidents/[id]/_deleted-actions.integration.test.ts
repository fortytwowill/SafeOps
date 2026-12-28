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
vi.mock('next-intl/server', () => ({ getTranslations: async () => (key: string) => key }))
import { eq } from 'drizzle-orm'
import { createClient, withTenant } from '@beaconhs/db'
import { incidents, tenants, tenantUsers, users } from '@beaconhs/db/schema'
import IncidentDetailPage from './page'
import { changeIncidentStatus } from './_mutations'

const url = process.env.DATABASE_URL,
  adminUrl = process.env.SUPERADMIN_DATABASE_URL
for (const value of [url, adminUrl]) {
  if (!value || !['localhost', '127.0.0.1'].includes(new URL(value).hostname))
    throw new Error('Deleted incident tests require an isolated localhost database')
}
const app = createClient({ url, max: 2 }),
  admin = createClient({ url: adminUrl, max: 2 })
const tenantId = randomUUID(),
  userId = randomUUID(),
  memberId = randomUUID()
const incidentId = randomUUID(),
  otherId = randomUUID()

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
  await admin.db.insert(tenants).values({ id: tenantId, slug: tenantId, name: 'Deleted incident' })
  await admin.db.insert(users).values({ id: userId, name: 'M', email: `${userId}@example.test` })
  await admin.db.insert(tenantUsers).values({ id: memberId, tenantId, userId })
  await admin.db.insert(incidents).values(
    [incidentId, otherId].map((id) => ({
      id,
      tenantId,
      reference: id,
      title: 'Test',
      type: 'near_miss' as const,
      severity: 'no_injury' as const,
      occurredAt: new Date(),
      reportedByTenantUserId: memberId,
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
const page = (drawer?: string) =>
  IncidentDetailPage({
    params: Promise.resolve({ id: incidentId }),
    searchParams: Promise.resolve({ drawer }),
  })

it('does not close or copy an incident deleted after the page was opened', async () => {
  signIn('incidents.read.all', 'incidents.update', 'incidents.close', 'incidents.create')
  const shown = [await page(), await page('copy')]
  await admin.db
    .update(incidents)
    .set({ deletedAt: new Date() })
    .where(eq(incidents.id, incidentId))
  const close = form({ id: incidentId, status: 'closed' })
  await expect(action(shown, 'updateStatus')!(close)).rejects.toThrow('Incident not found')
  expect(await changeIncidentStatus(auth.context!, incidentId, 'closed')).toBe(false)
  await action(shown, 'copyIncident')!(form({ id: incidentId }))
  const rows = await admin.db.select().from(incidents).where(eq(incidents.tenantId, tenantId))
  expect(rows).toHaveLength(2)
  expect(rows.find((row) => row.id === incidentId)!.status).toBe('reported')
})
