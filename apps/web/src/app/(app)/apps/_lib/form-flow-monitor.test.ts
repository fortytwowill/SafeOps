import { expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
vi.mock('@beaconhs/db', async (original) => ({
  ...(await original<typeof import('@beaconhs/db')>()),
  lockFormResponseForMutation: async () => ({ locked: false, status: 'submitted' }),
}))

import { createFormFlowAdapter } from './form-flow-adapter'

async function start(values: Record<string, unknown>) {
  const set = vi.fn((_: Record<string, unknown>) => ({ where: async () => undefined }))
  const ctx = {
    tenantId: 't',
    db: (run: (tx: unknown) => unknown) => run({ update: () => ({ set }) }),
  }
  await createFormFlowAdapter(ctx as never, 'response').handleExtraAction!(
    {
      action: 'start_monitored_session',
      intervalMinutes: 30,
      graceMinutes: 5,
      durationMinutes: 60,
      intervalFieldKey: 'interval',
      graceFieldKey: 'grace',
      durationFieldKey: 'duration',
    },
    { values } as never,
  )
  const row = set.mock.calls[0]![0]
  const from = row.lastCheckinAt as Date
  return [
    row.checkinIntervalMinutes,
    row.gracePeriodMinutes,
    ((row.expectedEndAt as Date).getTime() - from.getTime()) / 60_000,
  ]
}

it('takes the timer of a monitored session from the answers', async () => {
  expect(await start({ interval: '15', grace: 0, duration: 90.4 })).toEqual([15, 0, 90])
})

it.each([1e12, 0.2, -5, 'soon', '', null])(
  'falls back to the minutes of the author for the answer %j',
  async (answer) => {
    const values = { interval: answer, grace: answer === 0.2 ? -1 : answer, duration: answer }
    expect(await start(values)).toEqual([30, 5, 60])
  },
)
