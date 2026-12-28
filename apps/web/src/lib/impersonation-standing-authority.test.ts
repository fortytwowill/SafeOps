import { beforeEach, describe, expect, it, vi } from 'vitest'

// Schedules, push subscriptions and notification preferences keep acting for the member long after an
// impersonation session ends, so none may be created or driven during one.
const mocks = vi.hoisted(() => ({ context: vi.fn(), db: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/auth', () => ({ requireRequestContext: mocks.context }))
vi.mock('@beaconhs/jobs', () => ({ enqueueReportRun: vi.fn(), enqueueBriefRun: vi.fn() }))

import * as schedules from '@/app/(app)/reports/schedules/actions'
import * as preferences from '@/app/(app)/notifications/preferences/actions'
import * as push from '@/app/(app)/notifications/preferences/push-actions'
import * as briefs from './briefs/actions'

const id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const blocked = /blocked while impersonating/

beforeEach(() => {
  vi.clearAllMocks()
  mocks.db.mockRejectedValue(new Error('reached the database'))
  mocks.context.mockResolvedValue({
    tenantId: id,
    userId: 'target',
    membership: { id },
    isSuperAdmin: false,
    permissions: new Set(['reports.schedule', 'briefs.manage']),
    scopes: [],
    locale: 'en',
    impersonation: { actorUserId: 'admin' },
    db: mocks.db,
  })
})

describe('while impersonating a member', () => {
  it.each([
    ['saveNotificationPreferences', () => preferences.saveNotificationPreferences({ prefs: [] })],
    ['saveSchedule', () => schedules.saveSchedule(null, {} as never)],
    ['saveBriefSchedule', () => briefs.saveBriefSchedule({} as never)],
    ['setBriefScheduleActive', () => briefs.setBriefScheduleActive({ id, active: true })],
    ['runBriefScheduleNow', () => briefs.runBriefScheduleNow({ id })],
  ])('%s is refused', async (_name, run) => {
    expect(await run()).toMatchObject({ ok: false, error: expect.stringMatching(blocked) })
    expect(mocks.db).not.toHaveBeenCalled()
  })

  it.each([
    ['setScheduleActive', () => schedules.setScheduleActive(id, true)],
    ['runScheduleNow', () => schedules.runScheduleNow(id)],
    ['savePushSubscription', () => push.savePushSubscription({})],
    ['removePushSubscription', () => push.removePushSubscription({})],
    ['sendTestPush', () => push.sendTestPush()],
  ])('%s is refused', async (_name, run) => {
    await expect(run()).rejects.toThrow(blocked)
    expect(mocks.db).not.toHaveBeenCalled()
  })
})
