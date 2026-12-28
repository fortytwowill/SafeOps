import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
vi.mock('server-only', () => ({}))
import { eq } from 'drizzle-orm'
import { createClient } from '@beaconhs/db'
import { tenants } from '@beaconhs/db/schema'
import { getTenantPrintingSettings, saveTenantPrintingProvider } from './direct-printing'

const adminUrl = process.env.SUPERADMIN_DATABASE_URL
if (!adminUrl || !['localhost', '127.0.0.1'].includes(new URL(adminUrl).hostname))
  throw new Error('Printer settings tests require an isolated localhost database')
const admin = createClient({ url: adminUrl, max: 1 })
const ctx = { tenantId: randomUUID() }

const bridge = { provider: 'evolis-sdk', enabled: true, printer: 'Front desk' } as const
const card = {
  provider: 'cardpresso-wps',
  enabled: true,
  printer: 'Front desk',
  loginName: 'print',
  cardDocument: 'card',
} as const
const settings = async (provider: string) =>
  (await getTenantPrintingSettings(ctx)).find((row) => row.provider === provider)!

beforeAll(async () => {
  await admin.db.insert(tenants).values({ id: ctx.tenantId, slug: ctx.tenantId, name: 'Printing' })
})
afterAll(async () => {
  await admin.db.delete(tenants).where(eq(tenants.id, ctx.tenantId))
  await admin.sql.end()
})

describe('saved printer secrets', () => {
  it('keeps the bridge token on the same server and asks for it again on another', async () => {
    await saveTenantPrintingProvider(ctx, { ...bridge, url: 'https://a.test/print', token: 'tok' })
    await saveTenantPrintingProvider(ctx, { ...bridge, url: 'https://a.test/v2' })
    expect(await settings('evolis-sdk')).toMatchObject({ hasToken: true, configured: true })

    await expect(
      saveTenantPrintingProvider(ctx, { ...bridge, url: 'https://b.test/print' }),
    ).rejects.toThrow('Enter a bridge access token')
    await saveTenantPrintingProvider(ctx, { ...bridge, enabled: false, url: 'https://b.test/' })
    expect(await settings('evolis-sdk')).toMatchObject({ hasToken: false })
  })

  it('drops both cardPresso passwords when the server changes', async () => {
    await saveTenantPrintingProvider(ctx, {
      ...card,
      url: 'https://a.test/',
      basicAuthPassword: 'one',
      loginPassword: 'two',
    })
    await expect(
      saveTenantPrintingProvider(ctx, { ...card, url: 'https://b.test/' }),
    ).rejects.toThrow('Complete every required cardPresso field')
    await saveTenantPrintingProvider(ctx, { ...card, enabled: false, url: 'https://b.test/' })
    expect(await settings('cardpresso-wps')).toMatchObject({
      hasBasicAuthPassword: false,
      hasLoginPassword: false,
    })
  })
})
