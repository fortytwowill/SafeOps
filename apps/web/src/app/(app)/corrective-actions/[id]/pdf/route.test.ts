import { randomUUID } from 'node:crypto'
import { beforeEach, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  ctx: null as unknown,
  render: vi.fn(),
  audit: vi.fn(),
  canSee: vi.fn(),
}))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/auth', () => ({ requireRequestContext: async () => mocks.ctx }))
vi.mock('@/lib/audit', () => ({ recordAudit: mocks.audit }))
vi.mock('@/lib/module-pdf', () => ({ renderModulePdfResponse: mocks.render }))
vi.mock('@beaconhs/tenant/visibility', () => ({ canSeeRecord: mocks.canSee }))
import { GET } from './route'

const id = randomUUID()
beforeEach(() => {
  vi.clearAllMocks()
  mocks.ctx = {
    tenantId: randomUUID(),
    db: async (run: (tx: unknown) => unknown) =>
      run({
        select: () => ({
          from: () => ({
            where: () => ({
              limit: async () => [{ ownerTenantUserId: null, siteOrgUnitId: null }],
            }),
          }),
        }),
      }),
  }
  mocks.canSee.mockResolvedValue(true)
})

const call = () =>
  GET(new Request(`http://localhost/corrective-actions/${id}/pdf`), {
    params: Promise.resolve({ id }),
  })

it('audits a successfully rendered corrective-action PDF', async () => {
  mocks.render.mockResolvedValue(new Response('pdf', { status: 200 }))
  const response = await call()
  expect(response.status).toBe(200)
  expect(mocks.audit).toHaveBeenCalledWith(
    mocks.ctx,
    expect.objectContaining({ entityType: 'corrective_action', entityId: id, action: 'export' }),
  )
})

it('does not audit a failed render response', async () => {
  mocks.render.mockResolvedValue(Response.json({ error: 'failed' }, { status: 500 }))
  const response = await call()
  expect(response.status).toBe(500)
  expect(mocks.audit).not.toHaveBeenCalled()
})

it('does not audit when the render throws', async () => {
  mocks.render.mockRejectedValue(new Error('render failed'))
  await expect(call()).rejects.toThrow('render failed')
  expect(mocks.audit).not.toHaveBeenCalled()
})
