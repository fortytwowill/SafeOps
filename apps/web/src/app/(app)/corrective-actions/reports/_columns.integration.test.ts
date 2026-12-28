import { randomUUID } from 'node:crypto'
import { getTableColumns, is, Table } from 'drizzle-orm'
import { afterAll, expect, it, vi } from 'vitest'
import type { RequestContext } from '@beaconhs/tenant'
const auth = vi.hoisted(() => ({ context: null as RequestContext | null }))
vi.mock('server-only', () => ({}))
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
import { createClient, withTenant } from '@beaconhs/db'
import AgingReport from './aging/page'
import OverdueReport from './overdue/page'

const url = process.env.DATABASE_URL
if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname))
  throw new Error('Report column tests require an isolated localhost database')
const app = createClient({ url, max: 1 })
afterAll(() => app.sql.end())

it.each([
  ['aging', AgingReport],
  ['overdue', OverdueReport],
])('the %s report leaves the long text of each action in the database', async (_, report) => {
  const read: string[] = []
  const tenantId = randomUUID()
  auth.context = {
    tenantId,
    isSuperAdmin: true,
    permissions: new Set(),
    scopes: [],
    db: (run: Parameters<RequestContext['db']>[0]) =>
      withTenant(app.db, tenantId, (tx) =>
        run(
          new Proxy(tx, {
            get: (target, key) =>
              key !== 'select'
                ? Reflect.get(target, key)
                : (fields: Record<string, unknown>) => {
                    for (const group of Object.values(fields))
                      read.push(
                        ...Object.keys(is(group, Table) ? getTableColumns(group) : Object(group)),
                      )
                    return target.select(fields as never)
                  },
          }),
        ),
      ),
  } as unknown as RequestContext

  await report({ searchParams: Promise.resolve({}) })
  expect(read).toContain('reference')
  expect(read).not.toContain('description')
  expect(read).not.toContain('rootCause')
})
