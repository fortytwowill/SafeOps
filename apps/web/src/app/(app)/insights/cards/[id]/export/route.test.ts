import type { BhqlResult } from '@beaconhs/analytics'
import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ run: vi.fn(), card: vi.fn(), takeSlot: vi.fn() }))
vi.mock('@beaconhs/jobs/rate-limit', () => ({
  consumeRateLimit: async () => ({ allowed: true }),
  takeSlot: mocks.takeSlot,
  freeSlot: async () => undefined,
}))
vi.mock('@/lib/auth', () => ({
  requireExportContext: async () => ({ tenantId: 't', userId: 'u', locale: 'en' }),
}))
vi.mock('@/lib/audit', () => ({ recordAudit: vi.fn() }))
vi.mock('@/lib/analytics-access', () => ({ runAuthorizedBhql: mocks.run }))
vi.mock('@beaconhs/forms-pdf', () => ({ renderPivotMatrixPdf: vi.fn(), renderReportPdf: vi.fn() }))
vi.mock('../../../_access', () => ({ canViewInsights: () => true }))
vi.mock('../../_data', () => ({ loadCard: mocks.card }))
vi.mock('../../../_system-cards', () => ({ isTrustedSystemCard: () => false }))
vi.mock('../../../_ai-actions', () => ({ runInsightAiCard: vi.fn() }))
vi.mock('../../../../reports/_run', () => ({ loadTenantBranding: vi.fn() }))

import { GET } from './route'

const id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const csv = async (result: unknown) => {
  mocks.run.mockResolvedValue(result as BhqlResult)
  const response = await GET(new NextRequest(`https://example.test/x?format=csv`), {
    params: Promise.resolve({ id }),
  })
  expect(response.status).toBe(200)
  return (await response.text()).split('\n')
}

beforeEach(() => {
  mocks.card.mockResolvedValue({
    id,
    name: 'Card',
    kind: 'question',
    query: { source: 'people', stages: [{}] },
    vizSettings: {},
  })
})

describe('card CSV export', () => {
  it('writes flat values that look like a formula as plain text', async () => {
    const lines = await csv({
      shape: 'flat',
      columns: [
        { key: 'name', label: '=label' },
        { key: 'n', label: 'Count' },
      ],
      rows: [
        { name: '=1+1', n: -4 },
        { name: '@SUM(A1)', n: 2 },
      ],
    })
    expect(lines).toEqual(["'=label,Count", "'=1+1,-4", "'@SUM(A1),2"])
  })

  it('writes pivot labels and values that look like a formula as plain text', async () => {
    const lines = await csv({
      shape: 'pivot',
      rowDimensions: [{ key: 'person', label: 'Person' }],
      columnDimensions: [{ key: 'course', label: 'Course' }],
      valueMeasures: [{ key: 'v', label: 'V' }],
      rowKeys: [{ values: ['a'], labels: ['=A'] }],
      columnKeys: [{ values: ['b'], labels: ['+B'] }],
      cells: [[{ v: '-cmd' }]],
    })
    expect(lines).toEqual(["Person,'+B", "'=A,'-cmd"])
  })
})

it('refuses a PDF before running the query or the model when the person holds every slot', async () => {
  mocks.run.mockClear()
  mocks.takeSlot.mockResolvedValue(null)
  const response = await GET(new NextRequest('https://example.test/x?format=pdf'), {
    params: Promise.resolve({ id }),
  })
  expect(response.status).toBe(429)
  expect(mocks.run).not.toHaveBeenCalled()
})
