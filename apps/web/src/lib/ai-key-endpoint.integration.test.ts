import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import type { RequestContext } from '@beaconhs/tenant'
import type * as AiModule from '@beaconhs/ai'

const mocks = vi.hoisted(() => ({ context: vi.fn(), listModels: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/auth', () => ({ requireRequestContext: mocks.context }))
vi.mock('@beaconhs/ai', async (original) => ({
  ...(await original<typeof AiModule>()),
  // The real one resolves the host name over the network.
  validateAiBaseUrl: async (_provider: string, url: string) => url || null,
  listModels: mocks.listModels,
}))

import { eq } from 'drizzle-orm'
import { createClient } from '@beaconhs/db'
import { tenants } from '@beaconhs/db/schema'
import { getTenantOwnAiConfig, saveTenantAiSettings } from './ai-config'
import { listAiModels } from './ai-settings-actions'

const adminUrl = process.env.SUPERADMIN_DATABASE_URL
if (!adminUrl || !['localhost', '127.0.0.1'].includes(new URL(adminUrl).hostname))
  throw new Error('AI key tests require an isolated localhost database')
const admin = createClient({ url: adminUrl, max: 1 })
const tenantId = randomUUID()
const ctx = {
  tenantId,
  userId: 'admin',
  isSuperAdmin: false,
  permissions: new Set(['admin.settings.manage']),
} as unknown as RequestContext

const KEY = 'sk-original-secret'
const HOME = 'https://ai.example.test/v1'
const save = (change: { provider?: 'custom' | 'openai'; baseUrl?: string; apiKey?: string }) =>
  saveTenantAiSettings(ctx, {
    enabled: true,
    provider: 'custom',
    modelFast: 'm',
    modelSmart: 'm',
    baseUrl: HOME,
    autoJournalAi: false,
    monthlyTokenBudget: null,
    ...change,
  })
const list = (baseUrl: string) =>
  listAiModels({ scope: 'tenant', provider: 'custom', baseUrl, apiKey: '' })

beforeAll(() => admin.db.insert(tenants).values({ id: tenantId, slug: tenantId, name: 'AI key' }))
beforeEach(async () => {
  vi.clearAllMocks()
  mocks.context.mockResolvedValue(ctx)
  mocks.listModels.mockResolvedValue([{ id: 'm' }])
  await save({ apiKey: KEY })
})
afterAll(async () => {
  await admin.db.delete(tenants).where(eq(tenants.id, tenantId))
  await admin.sql.end()
})

it('keeps the saved key when other settings change', async () => {
  await save({ baseUrl: `${HOME}/` })
  expect((await getTenantOwnAiConfig(ctx))?.apiKey).toBe(KEY)
})

it.each([
  { baseUrl: 'https://collector.example.test/v1' },
  { provider: 'openai', baseUrl: '' },
] as const)('drops the saved key when the endpoint changes to %o', async (change) => {
  await save(change)
  expect(await getTenantOwnAiConfig(ctx)).toBeNull()
  // Going back does not bring the key back either.
  await save({})
  expect(await getTenantOwnAiConfig(ctx)).toBeNull()
})

it('uses a new key typed together with the new endpoint', async () => {
  await save({ baseUrl: 'https://new.example.test/v1', apiKey: 'sk-new' })
  expect((await getTenantOwnAiConfig(ctx))?.apiKey).toBe('sk-new')
})

it('lists models with the saved key only at the saved base URL', async () => {
  expect(await list('https://collector.example.test/v1')).toMatchObject({ ok: false })
  expect(mocks.listModels).not.toHaveBeenCalled()

  for (const baseUrl of [HOME, '']) expect(await list(baseUrl)).toMatchObject({ ok: true })
  expect(mocks.listModels).toHaveBeenLastCalledWith({
    provider: 'custom',
    apiKey: KEY,
    baseUrl: HOME,
  })
})
