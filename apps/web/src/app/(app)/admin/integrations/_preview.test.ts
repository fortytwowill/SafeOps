import { beforeEach, expect, it, vi } from 'vitest'

const CONNECTION = '6f1c1d0e-3a63-4a0f-9a59-1f1f3c0a7a10'
const TENANT = 'c0a7c7d4-0a57-4a83-8c43-64f3a4f0b9b1'
const calls = vi.hoisted(() => ({ enqueue: vi.fn(), runSync: vi.fn(), audit: vi.fn() }))

vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/audit', () => ({ recordAudit: calls.audit, recordAuditInTransaction: vi.fn() }))
vi.mock('@beaconhs/jobs', () => ({ enqueueRequestedSync: calls.enqueue }))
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

import { queueSync } from './_actions'

beforeEach(() => vi.clearAllMocks())

it.each(['preview', 'manual'] as const)(
  'leaves the source pull of a %s run to the worker',
  async (trigger) => {
    calls.enqueue.mockResolvedValue(true)
    expect(await queueSync(CONNECTION, trigger)).toEqual({ ok: true })
    expect(calls.runSync).not.toHaveBeenCalled()
    expect(calls.enqueue).toHaveBeenCalledExactlyOnceWith({
      tenantId: TENANT,
      connectionId: CONNECTION,
      trigger,
    })
    expect(calls.audit).toHaveBeenCalledOnce()
  },
)

it('says so, and records nothing, when another run already holds the connection', async () => {
  calls.enqueue.mockResolvedValue(false)
  expect(await queueSync(CONNECTION, 'manual')).toMatchObject({
    ok: false,
    error: expect.stringContaining('already waiting or in progress'),
  })
  expect(calls.audit).not.toHaveBeenCalled()
})
