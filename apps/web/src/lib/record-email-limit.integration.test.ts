import { randomUUID } from 'node:crypto'
import { beforeEach, expect, it, vi } from 'vitest'
import type { RequestContext } from '@beaconhs/tenant'

const mail = vi.hoisted(() => ({ enqueue: vi.fn() }))
const auth = vi.hoisted(() => ({ context: null as unknown }))
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/auth', () => ({ requireRequestContext: async () => auth.context }))
vi.mock('@/lib/audit', () => ({ recordAudit: vi.fn(), recordAuditInTransaction: vi.fn() }))
vi.mock('@/lib/email-identity', () => ({ actingUserEmailIdentity: async () => ({}) }))
vi.mock('@beaconhs/jobs', () => ({ enqueueEmail: mail.enqueue }))
vi.mock('@/lib/flows/subject-fields', () => ({ loadSubjectFields: async () => [] }))
vi.mock('@/lib/email-templates', () => ({
  loadTenantEmailTemplate: async () => ({ subjectTemplate: 'Hi', compiledHtml: '<p>Hi</p>' }),
}))

import { sendCorrectiveActionEmail } from '@/app/(app)/corrective-actions/_actions'
import { sendTestEmailTemplate } from '@/app/(app)/admin/email-templates/_actions'
import { assertRecordEmailAllowed } from './record-email-limit'

if (!['localhost', '127.0.0.1'].includes(new URL(process.env.REDIS_URL ?? '').hostname)) {
  throw new Error('Email limit tests require a localhost Redis')
}
const person = () => ({ tenantId: randomUUID(), userId: randomUUID(), impersonation: null })
const addresses = (count: number) => Array.from({ length: count }, (_, n) => `p${n}@example.test`)

beforeEach(() => mail.enqueue.mockClear())

it('refuses one email to more than 100 addresses', async () => {
  await assertRecordEmailAllowed(person(), addresses(100))
  await expect(assertRecordEmailAllowed(person(), addresses(101))).rejects.toThrow('at most 100')
})

it('counts recipients, not emails, for one person across the hour', async () => {
  const sender = person()
  const sent: boolean[] = []
  // Twice the budget, so an hour that ends during the test cannot hide the limit.
  for (let n = 0; n < 7; n += 1) {
    sent.push(
      await assertRecordEmailAllowed(sender, addresses(100)).then(
        () => true,
        () => false,
      ),
    )
  }
  expect(sent.slice(0, 3)).toEqual([true, true, true])
  expect(sent).toContain(false)
  await assertRecordEmailAllowed({ ...sender, userId: randomUUID() }, addresses(100))
})

it('does not email a corrective action for someone who may only read it', async () => {
  auth.context = {
    ...person(),
    isSuperAdmin: false,
    permissions: new Set(['ca.read.all']),
    db: async () => {
      throw new Error('must not load the record')
    },
  } as unknown as RequestContext
  expect(
    await sendCorrectiveActionEmail({ caId: randomUUID(), recipients: ['outside@example.test'] }),
  ).toEqual({ ok: false, error: 'Not authorized.' })
  expect(mail.enqueue).not.toHaveBeenCalled()
})

it('counts a template test send in the same budget', async () => {
  const sender = person()
  auth.context = { ...sender, locale: 'en', permissions: new Set(['admin.settings.manage']) }
  const test = () => sendTestEmailTemplate({ id: randomUUID(), to: 'outside@example.test' })
  expect(await test()).toEqual({ ok: true })
  await assertRecordEmailAllowed(sender, addresses(99))
  await assertRecordEmailAllowed(sender, addresses(100))
  await assertRecordEmailAllowed(sender, addresses(100))
  expect(await test()).toMatchObject({ ok: false, error: expect.stringContaining('last hour') })
  expect(mail.enqueue).toHaveBeenCalledOnce()
})
