import { expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ db: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/auth', () => ({
  requireRequestContext: async () => ({
    tenantId: 't',
    userId: 'member',
    isSuperAdmin: false,
    permissions: new Set(['reports.read']),
    impersonation: { actor: { userId: 'admin' } },
    db: mocks.db,
  }),
}))
import * as definition from '@/app/(app)/reports/definitions/[id]/export/route'
import * as run from '@/app/(app)/reports/schedules/[id]/runs/[runId]/pdf/route'
import { NextRequest } from 'next/server'

const id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const request = () => new NextRequest('https://example.test/export')

it.each([
  ['a report export', () => definition.GET(request(), { params: Promise.resolve({ id }) })],
  ['a scheduled run PDF', () => run.GET(request(), { params: Promise.resolve({ id, runId: id }) })],
])('refuses %s while impersonating', async (_name, download) => {
  await expect(download()).rejects.toThrow('blocked while impersonating: export')
  expect(mocks.db).not.toHaveBeenCalled()
})
