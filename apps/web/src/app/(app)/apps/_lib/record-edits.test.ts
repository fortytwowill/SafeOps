import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@beaconhs/db', () => ({
  isFormResponseParentLockedError: () => false,
  lockFormResponseForMutation: async () => true,
}))
vi.mock('@/lib/attachment-linking', () => ({ answerFileError: vi.fn() }))
vi.mock('@/lib/audit', () => ({ recordAudit: vi.fn() }))
vi.mock('./access', () => ({ canEditResponsePayload: () => true }))
vi.mock('./draft-persistence', () => ({ canFillResponse: async () => true }))
vi.mock('./score-router', () => ({ computeFormScore: vi.fn() }))
vi.mock('@beaconhs/forms-core', async (original) => {
  const actual = await original<typeof import('@beaconhs/forms-core')>()
  return { ...actual, normalizeFormResponseData: vi.fn(actual.normalizeFormResponseData) }
})

import { normalizeFormResponseData } from '@beaconhs/forms-core'
import type { RequestContext } from '@beaconhs/tenant'
import { saveAppRecordEdits } from './record-edits'

const schema = {
  sections: [
    { id: 'main', fields: [{ id: 'notes', type: 'rich_text', label: 'Notes' }] },
    {
      id: 'rows',
      repeating: true,
      fields: [{ id: 'detail', type: 'rich_text', label: 'Detail' }],
    },
  ],
}

function save(fieldId: string, value: unknown) {
  const row = {
    id: 'r',
    status: 'in_progress',
    locked: false,
    submittedBy: 'm',
    data: { notes: '<p>stored</p>' },
    draftData: null,
    schema,
  }
  const query = {
    select: () => query,
    from: () => query,
    innerJoin: () => query,
    where: () => query,
    limit: async () => [row],
  }
  const ctx = {
    tenantId: 't',
    locale: 'en',
    db: (run: (tx: unknown) => unknown) => run(query),
  } as unknown as RequestContext
  return saveAppRecordEdits(ctx, 'r', [{ fieldId, base: 'stale', value }])
}

const costly = '<b>x'.repeat(5_001)

describe('saveAppRecordEdits with a patch whose base is stale', () => {
  beforeEach(() => {
    vi.mocked(normalizeFormResponseData).mockClear()
  })

  it.each([
    ['a field', 'notes', costly, '<p>stored</p>'],
    ['a repeating section', 'rows', [{ detail: '<p>ok</p>' }, { detail: costly }], null],
    // Each row is within the limit for one answer; together they are not.
    [
      'many rows',
      'rows',
      Array.from({ length: 5 }, () => ({ detail: '<p>x</p>'.repeat(2_000) })),
      null,
    ],
  ])('never parses refused rich text in %s', async (_name, fieldId, value, current) => {
    await expect(save(fieldId, value)).resolves.toMatchObject({
      ok: true,
      applied: [],
      conflicts: [{ fieldId, current }],
    })
    expect(normalizeFormResponseData).not.toHaveBeenCalled()
  })

  it('still acknowledges a retry of the stored value and reports a real conflict', async () => {
    await expect(save('notes', '<p onclick="x()">stored</p>')).resolves.toMatchObject({
      applied: [{ fieldId: 'notes', stored: '<p>stored</p>' }],
      conflicts: [],
    })
    await expect(save('notes', '<p>other</p>')).resolves.toMatchObject({
      applied: [],
      conflicts: [{ fieldId: 'notes', current: '<p>stored</p>' }],
    })
  })
})
