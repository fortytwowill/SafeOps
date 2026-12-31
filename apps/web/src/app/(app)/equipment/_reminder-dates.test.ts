import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ auth: vi.fn() }))
vi.mock('@/lib/auth', () => ({ requireRequestContext: mocks.auth }))
vi.mock('@/lib/audit', () => ({ recordAudit: vi.fn(), recordAuditInTransaction: vi.fn() }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
import { completeEquipmentReminder, saveEquipmentReminder } from './_maintenance-actions'

const id = '10000000-0000-4000-8000-000000000001'
const inserted = vi.fn()
let dueOn = ''
const tx = {
  select: () => ({
    from: () => ({
      where: () => ({
        limit: () => ({
          for: async () => [{ id, dueOn, repeatIntervalValue: 1, repeatIntervalUnit: 'day' }],
        }),
      }),
    }),
  }),
  update: () => ({ set: () => ({ where: async () => undefined }) }),
  insert: () => ({ values: async (values: unknown) => inserted(values) }),
}

function complete() {
  const form = new FormData()
  form.set('id', id)
  return completeEquipmentReminder(form)
}

describe('equipment reminder dates', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.auth.mockResolvedValue({
      tenantId: id,
      membership: { id },
      permissions: new Set(['equipment.manage']),
      isSuperAdmin: true,
      db: async (run: (t: typeof tx) => unknown) => run(tx),
    })
  })

  it('completes a reminder at the end of the calendar without a next occurrence', async () => {
    dueOn = '9999-12-31'
    await complete()
    expect(inserted).not.toHaveBeenCalled()
  })

  it('rolls a long-overdue reminder forward to today', async () => {
    dueOn = '2020-01-01'
    await complete()
    const today = new Date().toISOString().slice(0, 10)
    expect(inserted).toHaveBeenCalledWith(expect.objectContaining({ dueOn: today }))
  })

  it.each(['9999-12-31', '0001-01-01'])('refuses to save the due date %s', async (value) => {
    await expect(
      saveEquipmentReminder({
        equipmentItemId: id,
        title: 'Check',
        details: null,
        dueOn: value,
        repeatIntervalValue: 1,
        repeatIntervalUnit: 'day',
        assignedToPersonId: null,
      }),
    ).resolves.toEqual({ ok: false, error: 'Due date is outside the allowed range.' })
  })
})
