import { beforeEach, expect, it, vi } from 'vitest'

const CONNECTION = '6f1c1d0e-3a63-4a0f-9a59-1f1f3c0a7a10'
const TENANT = 'c0a7c7d4-0a57-4a83-8c43-64f3a4f0b9b1'
const calls = vi.hoisted(() => ({ enqueue: vi.fn(), runSync: vi.fn() }))

vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/audit', () => ({ recordAudit: vi.fn(), recordAuditInTransaction: vi.fn() }))
vi.mock('@beaconhs/jobs', () => ({ enqueueScheduled: calls.enqueue }))
vi.mock('@beaconhs/sync', async (original) => ({
  ...(await original<typeof import('@beaconhs/sync')>()),
  runSync: calls.runSync,
}))
vi.mock('@/lib/auth', () => ({
  requireRequestContext: async () => ({
    tenantId: TENANT,
    isSuperAdmin: false,
    permissions: new Set(['admin.integrations.manage']),
    db: async () => ({ id: CONNECTION, connectorKey: 'database', config: {}, secrets: {} }),
  }),
}))

import { previewNow, runNow } from './_actions'

beforeEach(() => vi.clearAllMocks())

it.each([
  ['preview', previewNow],
  ['manual', runNow],
] as const)('leaves the source pull of a %s run to the worker', async (trigger, action) => {
  const form = new FormData()
  form.set('id', CONNECTION)
  calls.runSync.mockResolvedValue({ runId: null, status: 'success', stats: {}, error: null })
  await action(form)
  expect(calls.runSync).not.toHaveBeenCalled()
  expect(calls.enqueue).toHaveBeenCalledExactlyOnceWith('sync_run', {
    kind: 'sync_run',
    tenantId: TENANT,
    connectionId: CONNECTION,
    trigger,
  })
})
