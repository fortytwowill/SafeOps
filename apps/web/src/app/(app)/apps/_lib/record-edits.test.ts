import { beforeEach, describe, expect, it, vi } from 'vitest'

const parse = vi.hoisted(() => vi.fn())
vi.mock('server-only', () => ({}))
vi.mock('isomorphic-dompurify', async (original) => {
  const { default: purify } = await original<typeof import('isomorphic-dompurify')>()
  return { default: { sanitize: parse.mockImplementation(purify.sanitize) } }
})
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@beaconhs/db', () => ({
  isFormResponseParentLockedError: () => false,
  lockFormResponseForMutation: async () => true,
}))
vi.mock('@/lib/attachment-linking', () => ({ answerFileError: vi.fn() }))
vi.mock('@/lib/audit', () => ({ recordAudit: vi.fn() }))
vi.mock('./access', () => ({ canEditResponsePayload: () => true }))
vi.mock('./draft-persistence', () => ({ canFillResponse: async () => true }))
vi.mock('./score-router', () => ({ rescoreEditedResponse: vi.fn(() => ({})) }))

import type { RequestContext } from '@beaconhs/tenant'
import { saveAppRecordEdits } from './record-edits'

const many = (prefix: string, type: string) =>
  Array.from({ length: 200 }, (_, i) => ({ id: `${prefix}-${i}`, type, label: 'Field' }))

const schema = {
  sections: [
    {
      id: 'main',
      fields: [
        { id: 'notes', type: 'rich_text', label: 'Notes' },
        { id: 'title', type: 'text', label: 'Title' },
        ...many('text', 'text'),
        ...many('rich', 'rich_text'),
        {
          id: 'reason',
          type: 'text',
          label: 'Reason',
          showIf: { field: 'title', op: 'eq', value: 'late' },
        },
      ],
    },
    {
      id: 'rows',
      repeating: true,
      fields: [{ id: 'detail', type: 'rich_text', label: 'Detail' }],
    },
  ],
}

type Patch = { fieldId: string; base: unknown; value: unknown }

function save(fieldId: string, value: unknown) {
  return saveAll([{ fieldId, base: 'stale', value }])
}

function saveAll(patches: Patch[], data: Record<string, unknown> = { notes: '<p>stored</p>' }) {
  const row = {
    id: 'r',
    status: 'in_progress',
    locked: false,
    submittedBy: 'm',
    data,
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
  return saveAppRecordEdits(ctx, 'r', patches)
}

const costly = '<b>x'.repeat(5_001)

describe('saveAppRecordEdits with a patch whose base is stale', () => {
  beforeEach(() => {
    parse.mockClear()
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
    for (const [html] of parse.mock.calls) expect(html).not.toContain('<b>x<b>')
    // Once per row the budget allows, or per harmless row; never for them all.
    expect(parse.mock.calls.length).toBeLessThan(5)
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

  it('checks many patches without reading the stored answers again', async () => {
    const stored = {
      'text-0': 'now',
      notes: '<p>stored</p>'.repeat(100),
      rows: [{ detail: '<p>row</p>' }],
    }
    const patches = Array.from({ length: 200 }, (_, i) => ({
      fieldId: `text-${i}`,
      base: 'stale',
      value: 'now',
    }))
    const result = await saveAll(patches, stored)
    expect(result).toMatchObject({ ok: true, applied: [{ fieldId: 'text-0', stored: 'now' }] })
    expect(result).toHaveProperty('conflicts.length', 199)
    expect(parse).not.toHaveBeenCalled()
  })

  it('gives all stale rich text in one request the budget of one response', async () => {
    const patches = Array.from({ length: 200 }, (_, i) => ({
      fieldId: `rich-${i}`,
      base: 'stale',
      value: '<p>x</p>'.repeat(500),
    }))
    const result = await saveAll(patches, { 'rich-0': '<p>x</p>'.repeat(500) })
    expect(result).toMatchObject({ applied: [{ fieldId: 'rich-0' }] })
    expect(result).toHaveProperty('conflicts.length', 199)
    // Ten answers of 1,000 tags fit; each is parsed a few times.
    expect(parse.mock.calls.length).toBeLessThan(50)
  })

  it('treats an answer that would be hidden as not stored', async () => {
    await expect(
      saveAll([{ fieldId: 'reason', base: 'stale', value: 'traffic' }], { title: 'now' }),
    ).resolves.toMatchObject({ applied: [{ fieldId: 'reason' }], conflicts: [] })
    await expect(
      saveAll([{ fieldId: 'reason', base: 'stale', value: 'traffic' }], { title: 'late' }),
    ).resolves.toMatchObject({ applied: [], conflicts: [{ fieldId: 'reason', current: null }] })
  })
})
