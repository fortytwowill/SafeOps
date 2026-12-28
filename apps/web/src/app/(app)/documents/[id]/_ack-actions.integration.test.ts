import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import type { RequestContext } from '@beaconhs/tenant'
const auth = vi.hoisted(() => ({ context: null as RequestContext | null }))
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/auth', () => ({ requireRequestContext: async () => auth.context }))
vi.mock('@/lib/signature-storage', () => ({
  withStoredSignatureAttachment: (
    ctx: RequestContext,
    _: string,
    run: (...a: unknown[]) => unknown,
  ) => ctx.db((tx) => run(tx, signature.id) as never),
}))
const signature = vi.hoisted(() => ({ id: '00000000-0000-4000-8000-000000000001' }))
import { eq } from 'drizzle-orm'
import { createClient, withTenant } from '@beaconhs/db'
import {
  documents,
  documentVersions,
  people,
  tenants,
  tenantUsers,
  users,
} from '@beaconhs/db/schema'
import { acknowledgeDocument, addSignOffSigner } from './_ack-actions'

const url = process.env.DATABASE_URL,
  adminUrl = process.env.SUPERADMIN_DATABASE_URL
for (const value of [url, adminUrl]) {
  if (!value || !['localhost', '127.0.0.1'].includes(new URL(value).hostname))
    throw new Error('Sign-off error tests require an isolated localhost database')
}
const app = createClient({ url, max: 2 }),
  admin = createClient({ url: adminUrl, max: 2 })
const tenantId = randomUUID(),
  userId = randomUUID(),
  memberId = randomUUID()
const documentId = randomUUID(),
  versionId = randomUUID(),
  personId = randomUUID()

function signIn(...permissions: string[]) {
  auth.context = {
    tenantId,
    userId,
    membership: { id: memberId, displayName: 'Member' },
    personId: null,
    isSuperAdmin: false,
    permissions: new Set(permissions),
    scopes: [],
    timezone: 'UTC',
    locale: 'en',
    db: (run: Parameters<RequestContext['db']>[0]) => withTenant(app.db, tenantId, run),
  } as unknown as RequestContext
}

beforeAll(async () => {
  await admin.db.insert(tenants).values({ id: tenantId, slug: tenantId, name: 'Sign-off error' })
  await admin.db.insert(users).values({ id: userId, name: 'M', email: `${userId}@example.test` })
  await admin.db.insert(tenantUsers).values({ id: memberId, tenantId, userId })
  await admin.db
    .insert(documents)
    .values({ id: documentId, tenantId, key: 'D1', title: 'Procedure', status: 'published' })
  await admin.db.insert(people).values({ id: personId, tenantId, firstName: 'A', lastName: 'B' })
  await admin.db.insert(documentVersions).values({
    id: versionId,
    tenantId,
    documentId,
    version: 1,
    publishedAt: new Date(),
  })
})
afterAll(async () => {
  try {
    await admin.db.delete(tenants).where(eq(tenants.id, tenantId))
    await admin.db.delete(users).where(eq(users.id, userId))
  } finally {
    await app.sql.end()
    await admin.sql.end()
  }
})

it('keeps query text out of a failed sign-off', async () => {
  signIn('documents.read', 'documents.signoff', 'documents.acknowledge')
  const result = await addSignOffSigner({
    documentId,
    versionId,
    personId,
    signatureDataUrl: 'data:image/png;base64,AAAA',
    session: { title: 'Toolbox \u0000 talk' },
  })
  expect(result).toEqual({ ok: false, error: 'The signer could not be added' })
})

it('still says what is wrong with an acknowledgment', async () => {
  signIn('documents.acknowledge')
  expect(await acknowledgeDocument({ documentId })).toEqual({
    ok: false,
    error: 'Your account is not linked to a person record',
  })
})
