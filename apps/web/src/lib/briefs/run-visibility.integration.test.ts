import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import type { RequestContext } from '@beaconhs/tenant'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/auth', () => ({ requireRequestContext: async () => null }))

import { eq } from 'drizzle-orm'
import { createClient, withTenant } from '@beaconhs/db'
import { apiKeys, briefRuns, briefs, tenants, tenantUsers, users } from '@beaconhs/db/schema'
import { getBriefRunApi, listBriefRunsApi } from '@/lib/api/briefs'
import { BRIEF_TOOLS } from '@/lib/assistant/tools-briefs'
import { latestBriefRuns, loadBriefRun, loadLatestBriefHeadlines } from './data'

const url = process.env.DATABASE_URL
const adminUrl = process.env.SUPERADMIN_DATABASE_URL
for (const value of [url, adminUrl]) {
  if (!value || !['localhost', '127.0.0.1'].includes(new URL(value).hostname))
    throw new Error('Brief visibility tests require an isolated localhost database')
}
const app = createClient({ url, max: 2 })
const admin = createClient({ url: adminUrl, max: 1 })
const [tenantId, briefId, runId, keyId, otherKeyId] = Array.from({ length: 5 }, () => randomUUID())
const manager = { userId: randomUUID(), id: randomUUID() }
const reader = { userId: randomUUID(), id: randomUUID() }

const context = (who: typeof reader | null, permissions: string[], apiKey?: string) =>
  ({
    tenantId,
    userId: who?.userId ?? manager.userId,
    membership: who ? { id: who.id } : null,
    apiKey: apiKey ? { id: apiKey, name: 'key' } : null,
    isSuperAdmin: false,
    permissions: new Set(['briefs.read', ...permissions]),
    scopes: [],
    db: (run: Parameters<RequestContext['db']>[0]) => withTenant(app.db, tenantId!, run),
  }) as unknown as RequestContext

const tool = (name: string) => BRIEF_TOOLS.find((t) => t.name === name)!
/** Everything a brief reader can open that shows this run. */
async function seenBy(ctx: RequestContext) {
  const found = (await tool('find_briefs').execute({}, ctx)) as {
    data: { items: Array<{ recentRuns: unknown[] }> }
  }
  return {
    page: (await loadBriefRun(ctx, briefId!, runId!)) !== null,
    latest: (await latestBriefRuns(ctx, [briefId!])).size === 1,
    dashboard: (await ctx.db((tx) => loadLatestBriefHeadlines(ctx, tx))).length === 1,
    toolList: found.data.items[0]!.recentRuns.length === 1,
    toolRead: (await tool('read_brief_run').execute({ runId }, ctx)).ok,
    api: await getBriefRunApi(ctx, briefId!, runId!).then(
      () => true,
      () => false,
    ),
    apiList: (await listBriefRunsApi(ctx, briefId!, new URLSearchParams())).pagination.total === 1,
  }
}
const all = (value: boolean) => ({
  page: value,
  latest: value,
  dashboard: value,
  toolList: value,
  toolRead: value,
  api: value,
  apiList: value,
})

beforeAll(async () => {
  await admin.db.insert(tenants).values({ id: tenantId, slug: tenantId!, name: 'Briefs' })
  for (const { userId, id } of [manager, reader]) {
    await admin.db.insert(users).values({ id: userId, name: 'U', email: `${userId}@example.test` })
    await admin.db.insert(tenantUsers).values({ id, tenantId: tenantId!, userId })
  }
  await admin.db
    .insert(briefs)
    .values({ id: briefId, tenantId, name: 'Brief', spec: {} } as typeof briefs.$inferInsert)
  for (const id of [keyId, otherKeyId])
    await admin.db.insert(apiKeys).values({
      id,
      tenantId,
      name: 'key',
      prefix: id!.slice(0, 8),
      keyHash: id,
    } as typeof apiKeys.$inferInsert)
  await admin.db.insert(briefRuns).values({
    id: runId,
    tenantId,
    briefId,
    trigger: 'api',
    status: 'succeeded',
    briefName: 'Brief',
    specVersion: 1,
    specSnapshot: { sources: [{ key: 'incidents', params: {} }] },
    windowStart: new Date(0),
    windowEnd: new Date(1),
    windowLabel: 'Day',
    timezone: 'UTC',
    runAsTenantUserId: manager.id,
    requestedByApiKeyId: keyId,
    result: { headline: 'Secret' },
    evidence: { facts: [], records: [] },
  } as unknown as typeof briefRuns.$inferInsert)
})
afterAll(async () => {
  await admin.db.delete(tenants).where(eq(tenants.id, tenantId!))
  for (const { userId } of [manager, reader])
    await admin.db.delete(users).where(eq(users.id, userId))
  await app.sql.end()
  await admin.sql.end()
})

it('hides a run from a brief reader who cannot read its sources company-wide', async () => {
  expect(await seenBy(context(reader, []))).toEqual(all(false))
  expect(await seenBy(context(reader, ['incidents.read.site']))).toEqual(all(false))
  // The key's owner made the run, but the key itself has no incident access.
  expect(await seenBy(context(null, [], otherKeyId))).toEqual(all(false))
})

it('shows a run to its author, the key that asked for it, and full readers of its sources', async () => {
  expect(await seenBy(context(manager, []))).toEqual(all(true))
  expect(await seenBy(context(null, [], keyId))).toEqual(all(true))
  expect(await seenBy(context(reader, ['incidents.read.all']))).toEqual(all(true))
})
