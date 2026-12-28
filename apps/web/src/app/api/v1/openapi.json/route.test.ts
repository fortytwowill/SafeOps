import { expect, it, vi } from 'vitest'

const key = vi.hoisted(() => ({ permissions: [] as string[] }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/api/auth', () => ({
  authenticateApiKey: async () => ({
    ctx: { db: (run: (tx: unknown) => unknown) => run({}) },
    key: { ...key, builderTemplateIds: [], rateLimitHeaders: {} },
  }),
}))
vi.mock('@beaconhs/reports/server', () => ({
  loadBeaconCustomReportColumns: async (_tx: unknown, table: string) => [
    { key: `custom_${table}`, label: `Custom ${table}`, kind: 'text' },
  ],
}))
import { GET } from './route'

it('describes the custom fields of an entity only to a key that may read it', async () => {
  const document = async (...permissions: string[]) => {
    key.permissions = permissions
    const response = await GET(
      new Request('http://localhost/api/v1/openapi.json', {
        headers: { authorization: 'Bearer x' },
      }),
    )
    expect(response.status).toBe(200)
    return response.text()
  }
  expect(await document('incidents.read.all')).toContain('custom_incidents')
  expect(await document('incidents.read.all')).not.toContain('custom_documents')
  expect(await document()).not.toContain('custom_')
})
