import { NextRequest } from 'next/server'
import { beforeEach, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  context: vi.fn(),
  print: vi.fn(),
  limit: vi.fn(),
  rendered: async () => ({ images: ['front', 'back'], provider: 'evolis-sdk' }),
  // Every viewer may see the credential; these tests are about the printer.
  visible: async () => ({ certificateId: 'certificate-1' }),
}))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/auth', () => ({ requireRequestContext: mocks.context }))
vi.mock('@/lib/audit', () => ({ recordAudit: vi.fn() }))
vi.mock('@beaconhs/jobs/rate-limit', () => ({ consumeRateLimit: mocks.limit }))
vi.mock('@/lib/direct-printing', () => ({
  sendDirectPrint: mocks.print,
  DIRECT_PRINT_PROVIDER_LABELS: {},
}))
vi.mock('@/lib/training-credential-pdf', () => ({
  renderTrainingCredentialPngs: mocks.rendered,
  renderSkillCredentialPngs: mocks.rendered,
}))
vi.mock('@/lib/person-badge', () => ({ renderPersonBadgePngs: mocks.rendered }))
vi.mock('@/lib/training-credential-access', () => ({
  trainingCertificateForRecord: mocks.visible,
  skillCertificateForAssignment: mocks.visible,
}))
import { POST as printBadge } from '@/app/(app)/people/[id]/badge/print/route'
import { POST as printRecord } from '@/app/(app)/training/records/[id]/certificate/print/route'
import { POST as printSkill } from '@/app/(app)/training/skills/[id]/certificate/print/route'

const id = '11111111-1111-4111-8111-111111111111'
const routes = [
  ['record card', printRecord],
  ['skill card', printSkill],
  ['ID badge', printBadge],
] as const

function print(route: (typeof routes)[number][1], site = 'same-origin') {
  return route(
    new NextRequest('https://app.example.test/print', {
      method: 'POST',
      headers: { 'sec-fetch-site': site },
      body: JSON.stringify({ outputId: 'wallet' }),
    }),
    { params: Promise.resolve({ id }) },
  )
}
function as(...permissions: string[]) {
  mocks.context.mockResolvedValue({
    tenantId: 'tenant-1',
    userId: 'user-1',
    isSuperAdmin: false,
    permissions: new Set(permissions),
  })
}
beforeEach(() => {
  vi.clearAllMocks()
  mocks.print.mockResolvedValue({ jobId: '1' })
  mocks.limit.mockResolvedValue({ allowed: true })
  as('training.record.create', 'admin.org.manage')
})

it.each(routes)('prints a %s for staff', async (_name, route) => {
  expect((await print(route)).status).toBe(200)
  expect(mocks.print).toHaveBeenCalledOnce()
})

it.each(routes.slice(0, 2))('refuses a %s to someone who only sees it', async (_name, route) => {
  as('training.read.self', 'training.read.all')
  expect((await print(route)).status).toBe(403)
  expect(mocks.print).not.toHaveBeenCalled()
})

it.each(routes)('refuses a %s requested by another site', async (_name, route) => {
  for (const site of ['same-site', 'cross-site'])
    expect((await print(route, site)).status).toBe(403)
  expect(mocks.print).not.toHaveBeenCalled()
})

it.each(routes)('stops a %s over the hourly limit', async (_name, route) => {
  mocks.limit.mockResolvedValue({ allowed: false })
  expect((await print(route)).status).toBe(429)
  expect(mocks.print).not.toHaveBeenCalled()
})
