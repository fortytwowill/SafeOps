import { expect, it, vi } from 'vitest'
import type { Job } from 'bullmq'
import type { PushJobData } from '@beaconhs/jobs'
const mocks = vi.hoisted(() => ({
  enabled: vi.fn(async () => false),
  send: vi.fn(),
  select: vi.fn(),
  remove: vi.fn(),
}))
// processPush reads the VAPID settings when the module loads.
vi.hoisted(() => {
  process.env.VAPID_PUBLIC_KEY = 'public'
  process.env.VAPID_PRIVATE_KEY = 'private'
  process.env.VAPID_SUBJECT = 'mailto:ops@example.test'
  process.env.BETTER_AUTH_SECRET ||= 'test-only-secret-for-push-worker-tests'
})
vi.mock('@beaconhs/events', () => ({ isNotificationCategoryEnabled: mocks.enabled }))
vi.mock('@beaconhs/db', () => ({
  db: {},
  withTenant: async (_db: unknown, _tenant: string, run: (tx: unknown) => Promise<unknown>) =>
    run({ select: mocks.select, delete: mocks.remove }),
}))
vi.mock('@beaconhs/jobs', async (original) => ({
  ...(await original<typeof import('@beaconhs/jobs')>()),
  sendWebPushNotification: mocks.send,
}))
import { processPush } from './push'
it('drops queued pushes when reminders or their category are paused', async () => {
  await expect(
    processPush({
      data: {
        tenantId: '00000000-0000-4000-8000-000000000001',
        userId: 'worker',
        subscriptionId: '00000000-0000-4000-8000-000000000002',
        category: 'compliance',
        title: 'Overdue',
      },
    } as Job<PushJobData>),
  ).resolves.toBeUndefined()
  expect(mocks.enabled).toHaveBeenCalledWith(
    expect.anything(),
    '00000000-0000-4000-8000-000000000001',
    'compliance',
  )
  expect(mocks.select).not.toHaveBeenCalled()
  expect(mocks.send).not.toHaveBeenCalled()
})

it('keeps a subscription whose keys this process cannot open', async () => {
  mocks.enabled.mockResolvedValueOnce(true)
  // Sealed under a key this process does not have.
  const sealed = 'sealed:v1:bm9uY2U=.Y2lwaGVy'
  mocks.select.mockReturnValueOnce({
    from: () => ({
      where: () => ({
        limit: async () => [
          { endpoint: 'https://push.example.test', p256dh: sealed, auth: sealed },
        ],
      }),
    }),
  })
  await expect(
    processPush({
      data: {
        tenantId: '00000000-0000-4000-8000-000000000001',
        userId: 'worker',
        subscriptionId: '00000000-0000-4000-8000-000000000002',
        category: 'compliance',
        title: 'Overdue',
      },
    } as Job<PushJobData>),
  ).rejects.toThrow('DATA_ENCRYPTION_KEY')
  expect(mocks.remove).not.toHaveBeenCalled()
  expect(mocks.send).not.toHaveBeenCalled()
})
