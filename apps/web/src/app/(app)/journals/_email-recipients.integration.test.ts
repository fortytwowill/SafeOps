import { randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { createClient, withTenant } from '@beaconhs/db'
import { journalEntries, people, tenants, users } from '@beaconhs/db/schema'
import type { RequestContext } from '@beaconhs/tenant'

const mocks = vi.hoisted(() => ({ ctx: null as unknown, enqueue: vi.fn(), describe: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/auth', () => ({ requireRequestContext: async () => mocks.ctx }))
vi.mock('@/lib/audit', () => ({ recordAudit: vi.fn(), recordAuditInTransaction: vi.fn() }))
vi.mock('@beaconhs/jobs', async (original) => ({
  ...(await original<object>()),
  enqueueEmail: mocks.enqueue,
}))
vi.mock('@/lib/email-sender', () => ({ actingUserEmailIdentity: async () => ({}) }))
import { sendJournalEntryEmail } from './_send-email'

for (const url of [process.env.DATABASE_URL, process.env.SUPERADMIN_DATABASE_URL]) {
  if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname))
    throw new Error('This test requires an isolated localhost database')
}
const app = createClient({ url: process.env.DATABASE_URL })
const admin = createClient({ url: process.env.SUPERADMIN_DATABASE_URL })
const tenantId = randomUUID()
const userId = randomUUID()

beforeAll(async () => {
  await admin.db.insert(tenants).values({ id: tenantId, slug: tenantId, name: 'Journals' })
  await admin.db.insert(users).values({ id: userId, name: 'U', email: `${userId}@example.com` })
  mocks.ctx = {
    tenantId,
    userId,
    membership: null,
    isSuperAdmin: true,
    permissions: new Set(['*']),
    scopes: [],
    timezone: 'UTC',
    locale: 'en',
    defaultLocale: 'en',
    db: (run: Parameters<RequestContext['db']>[0]) => withTenant(app.db, tenantId, run),
  }
})
afterAll(async () => {
  await admin.db.delete(tenants).where(eq(tenants.id, tenantId))
  await admin.db.delete(users).where(eq(users.id, userId))
  await Promise.all([app.sql.end(), admin.sql.end()])
})

it('emails the author and supervisor only while they are active', async () => {
  const [author, supervisor] = await admin.db
    .insert(people)
    .values([
      { tenantId, firstName: 'Ann', lastName: 'Author', email: 'author@example.test' },
      { tenantId, firstName: 'Sam', lastName: 'Super', email: 'super@example.test' },
    ])
    .returning()
  const [entry] = await admin.db
    .insert(journalEntries)
    .values({
      tenantId,
      reference: 'J-1',
      entryDate: '2026-12-01',
      personId: author!.id,
      supervisorPersonId: supervisor!.id,
    })
    .returning()
  const send = async () => {
    mocks.enqueue.mockClear()
    await sendJournalEntryEmail(mocks.ctx as RequestContext, entry!.id)
    return mocks.enqueue.mock.lastCall?.[0]
  }
  expect((await send()).to).toEqual(['super@example.test', 'author@example.test'])

  await admin.db.update(people).set({ status: 'terminated' }).where(eq(people.id, author!.id))
  const mail = await send()
  expect(mail.to).toEqual(['super@example.test'])
  // The recap still names the person who wrote it.
  expect(mail.text).toContain('Ann Author')

  await admin.db.update(people).set({ deletedAt: new Date() }).where(eq(people.id, supervisor!.id))
  expect(await send()).toBeUndefined()
})
