import { randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { createClient, withTenant } from '@beaconhs/db'
import { correctiveActions, documents, tenants } from '@beaconhs/db/schema'
import type { RequestContext } from '@beaconhs/tenant'

const mocks = vi.hoisted(() => ({ context: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('../../../lib/auth', () => ({ getRequestContext: mocks.context }))
import { GET } from './route'

for (const url of [process.env.DATABASE_URL, process.env.SUPERADMIN_DATABASE_URL]) {
  if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname))
    throw new Error('Picker visibility tests require an isolated localhost database')
}
const app = createClient({ url: process.env.DATABASE_URL })
const admin = createClient({ url: process.env.SUPERADMIN_DATABASE_URL })
const tenantId = randomUUID()

async function labels(lookup: string, ...permissions: string[]) {
  mocks.context.mockResolvedValue({
    tenantId,
    userId: randomUUID(),
    membership: null,
    personId: null,
    isSuperAdmin: false,
    permissions: new Set(permissions),
    scopes: [],
    locale: 'en',
    db: (run: Parameters<RequestContext['db']>[0]) => withTenant(app.db, tenantId, run),
  })
  const response = await GET(new Request(`http://localhost/api/picker-options?lookup=${lookup}`))
  expect(response.status).toBe(200)
  const body = (await response.json()) as { options: { label: string }[] }
  return body.options.map((option) => option.label)
}

beforeAll(async () => {
  await admin.db.insert(tenants).values({ id: tenantId, slug: tenantId, name: 'Pickers' })
  await admin.db.insert(documents).values([
    { tenantId, key: 'live', title: 'Live policy', status: 'published' },
    { tenantId, key: 'draft', title: 'Draft policy', status: 'draft' },
  ])
  await admin.db
    .insert(correctiveActions)
    .values({ tenantId, reference: 'CA-1', title: 'Private', severity: 'high', source: 'incident' })
})
afterAll(async () => {
  await admin.db.delete(tenants).where(eq(tenants.id, tenantId))
  await Promise.all([app.sql.end(), admin.sql.end()])
})

it('offers unpublished documents for an obligation only to document managers', async () => {
  const lookup = 'compliance-obligation-documents'
  expect(await labels(lookup, 'compliance.assign')).toEqual(['Live policy'])
  expect(await labels(lookup, 'compliance.assign', 'documents.manage')).toEqual([
    'Draft policy',
    'Live policy',
  ])
})

it('offers a management review only the corrective actions its editor may read', async () => {
  const lookup = 'management-review-actions'
  expect(await labels(lookup, 'documents.manage')).toEqual([])
  expect(await labels(lookup, 'documents.manage', 'ca.read.all')).toEqual(['CA-1 · Private'])
})
