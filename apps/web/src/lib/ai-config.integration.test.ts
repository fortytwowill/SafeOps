import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import { sealSecret } from '@beaconhs/crypto'
import { createClient } from '@beaconhs/db'
import { platformSettings, PLATFORM_SETTINGS_ID, tenants } from '@beaconhs/db/schema'
import {
  resolveTenantAi,
  type StoredAiSettings,
  type StoredPlatformAiSettings,
} from '@beaconhs/ai/tenant-config'

const url = process.env.SUPERADMIN_DATABASE_URL
if (!url || !['localhost', '127.0.0.1', '::1', '[::1]'].includes(new URL(url).hostname))
  throw new Error('This test requires an isolated localhost database')
const admin = createClient({ url, max: 1 })
const tenantId = randomUUID()

function key(apiKey: string) {
  const sealed = sealSecret(apiKey)
  return { keyCiphertext: sealed.ciphertext, keyNonce: sealed.nonce }
}
const platformAi: StoredPlatformAiSettings = { provider: 'anthropic', ...key('platform-key') }
let previousPlatform: unknown

async function configure(tenant: StoredAiSettings, platform: StoredPlatformAiSettings) {
  await admin.db
    .update(tenants)
    .set({ settings: { ai: tenant } })
    .where(eq(tenants.id, tenantId))
  await admin.db
    .insert(platformSettings)
    .values({ id: PLATFORM_SETTINGS_ID, ai: platform })
    .onConflictDoUpdate({ target: platformSettings.id, set: { ai: platform } })
}

beforeAll(async () => {
  await admin.db.insert(tenants).values({ id: tenantId, slug: tenantId, name: 'AI' })
  const [row] = await admin.db.select({ ai: platformSettings.ai }).from(platformSettings)
  previousPlatform = row?.ai ?? {}
})
afterAll(async () => {
  await admin.db.update(platformSettings).set({ ai: previousPlatform as never })
  await admin.db.delete(tenants).where(eq(tenants.id, tenantId))
  await admin.sql.end()
})

it('a tenant that switched AI off is not sent to the platform provider', async () => {
  await configure({ enabled: false }, platformAi)
  const off = await resolveTenantAi(tenantId)
  expect(off.config).toBeNull()
  expect(off.reason).toBe('disabled')

  await configure({}, platformAi)
  expect((await resolveTenantAi(tenantId)).config?.apiKey).toBe('platform-key')
  // "Force the platform default for all tenants" ignores the tenant's settings.
  await configure({ enabled: false }, { ...platformAi, mode: 'global_only' })
  expect((await resolveTenantAi(tenantId)).config?.apiKey).toBe('platform-key')
})
