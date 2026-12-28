import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import type { RequestContext } from '@beaconhs/tenant'

const auth = vi.hoisted(() => ({
  context: null as RequestContext | null,
}))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/auth', () => ({ requireRequestContext: async () => auth.context }))
vi.mock('@/i18n/generated.server', () => ({
  getGeneratedTranslations: async () => (key: string) => key,
  getGeneratedValueTranslations: async () => (value: unknown) => value,
}))
vi.mock('@/lib/audit', () => ({ recordAudit: vi.fn(), recordAuditInTransaction: vi.fn() }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next-intl/server', () => ({ getTranslations: async () => (key: string) => key }))

import { eq } from 'drizzle-orm'
import { createClient, withTenant } from '@beaconhs/db'
import { tenants, users } from '@beaconhs/db/schema'
import { saveStationSettings } from '../../equipment/station/settings/_actions'
import AdminSettingsPage from './page'

const url = process.env.DATABASE_URL
const adminUrl = process.env.SUPERADMIN_DATABASE_URL
for (const value of [url, adminUrl]) {
  if (!value || !['localhost', '127.0.0.1'].includes(new URL(value).hostname))
    throw new Error('Tenant settings tests require an isolated localhost database')
}
const app = createClient({ url, max: 4 })
const admin = createClient({ url: adminUrl, max: 2 })
const tenantId = randomUUID()
const userId = randomUUID()

beforeAll(async () => {
  await admin.db.insert(tenants).values({ id: tenantId, slug: tenantId, name: 'Page' })
  await admin.db
    .insert(users)
    .values({ id: userId, name: 'Viewer', email: `${userId}@example.test` })
  auth.context = {
    tenantId,
    userId,
    membership: null,
    isSuperAdmin: false,
    permissions: new Set(['admin.settings.manage', 'equipment.manage']),
    scopes: [{ type: 'tenant' }],
    timezone: 'UTC',
    locale: 'en',
    db: (run: never) => withTenant(app.db, tenantId, run),
  } as unknown as RequestContext
})
afterAll(async () => {
  await admin.db.delete(tenants).where(eq(tenants.id, tenantId))
  await admin.db.delete(users).where(eq(users.id, userId))
  await app.sql.end()
  await admin.sql.end()
})

/** The server action of the settings form. */
function formAction(node: unknown): ((data: FormData) => Promise<void>) | undefined {
  if (Array.isArray(node)) return node.map(formAction).find(Boolean)
  if (!node || typeof node !== 'object' || !('props' in node)) return undefined
  const props = node.props as Record<string, unknown>
  if (typeof props.action === 'function') return props.action as never
  return Object.values(props).map(formAction).find(Boolean)
}
async function save(values: Record<string, string>) {
  const form = new FormData()
  for (const [key, value] of Object.entries({ name: 'Acme', defaultLanguage: 'en', ...values }))
    form.set(key, value)
  await formAction(await AdminSettingsPage())!(form)
}
const stored = async () =>
  (await admin.db.select().from(tenants).where(eq(tenants.id, tenantId)))[0]!

const station = (pin: string | null, clear = false) =>
  saveStationSettings({
    defaultCheckInOrgUnitId: null,
    stationPin: pin,
    clearStationPin: clear,
    scanMode: 'toggle',
    requireHolderOnCheckout: false,
    requireConditionOnCheckin: false,
    soundEnabled: true,
  })

it('changes no kiosk PIN while viewing as another user', async () => {
  await save({ kioskPin: '482159' })
  const { kioskPin } = await stored()
  expect(kioskPin).toBeTruthy()
  auth.context = { ...auth.context!, impersonation: { actor: {} } as never }
  const BLOCKED = 'blocked while impersonating'
  await expect(save({ kioskPin: '111222' })).rejects.toThrow(BLOCKED)
  await expect(save({ clearKioskPin: 'on' })).rejects.toThrow(BLOCKED)
  await expect(station('111222')).rejects.toThrow(BLOCKED)
  await expect(station(null, true)).rejects.toThrow(BLOCKED)
  await save({ name: 'Renamed' })
  expect(await station(null)).toEqual({ ok: true })
  expect(await stored()).toMatchObject({ kioskPin, name: 'Renamed' })
})
