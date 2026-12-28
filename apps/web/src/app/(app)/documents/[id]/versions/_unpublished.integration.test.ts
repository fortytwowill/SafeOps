import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import type { RequestContext } from '@beaconhs/tenant'
const auth = vi.hoisted(() => ({ context: null as RequestContext | null }))
vi.mock('server-only', () => ({}))
// The editor token is bound to the caller's session.
vi.mock('next/headers', () => ({ headers: async () => new Headers() }))
vi.mock('@beaconhs/auth', async (actual) => ({
  ...(await actual<object>()),
  getAuth: () => ({ api: { getSession: async () => ({ session: { id: userId } }) } }),
}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/auth', () => ({ requireRequestContext: async () => auth.context }))
vi.mock('@/i18n/generated', () => ({
  GeneratedText: () => null,
  GeneratedValue: () => null,
  EnumLabel: () => null,
}))
vi.mock('@/i18n/generated.server', () => ({
  getGeneratedTranslations: async () => (key: string) => key,
  getGeneratedValueTranslations: async () => (key: string) => key,
  getEnumLabels: async () => (key: string) => key,
}))
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NOT_FOUND')
  },
  redirect: vi.fn(),
}))
vi.mock('@/lib/collabora', () => ({
  getCollaboraEditUrl: async () => 'http://localhost/edit',
  buildEditorUrl: () => 'http://localhost/edit',
}))
vi.mock('@/lib/audit', () => ({ recordAudit: vi.fn(), recordAuditInTransaction: vi.fn() }))
vi.mock('@beaconhs/storage', async (actual) => ({
  ...(await actual<object>()),
  getObjectStream: async () => ({ stream: null }),
}))
import { eq } from 'drizzle-orm'
import { createClient, withTenant } from '@beaconhs/db'
import {
  attachments,
  documents,
  documentVersions,
  sessions,
  storageObjectDeletionOutbox,
  tenants,
  tenantUsers,
  users,
} from '@beaconhs/db/schema'
import { NextRequest } from 'next/server'
import { wopiGrantCanAccessFile } from '@/lib/wopi-access'
import type { WopiGrant } from '@/lib/wopi'
import { getDocumentWriterSession } from '../_master-actions'
import { GET } from './[versionId]/download/route'
import ChangesPage from './[versionId]/changes/page'

const url = process.env.DATABASE_URL,
  adminUrl = process.env.SUPERADMIN_DATABASE_URL
for (const value of [url, adminUrl]) {
  if (!value || !['localhost', '127.0.0.1'].includes(new URL(value).hostname))
    throw new Error('Version access tests require an isolated localhost database')
}
const app = createClient({ url, max: 2 }),
  admin = createClient({ url: adminUrl, max: 2 })
const tenantId = randomUUID(),
  userId = randomUUID(),
  memberId = randomUUID()
const documentId = randomUUID(),
  versionId = randomUUID(),
  attachmentId = randomUUID()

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
  await admin.db.insert(tenants).values({ id: tenantId, slug: tenantId, name: 'Version access' })
  await admin.db.insert(users).values({ id: userId, name: 'M', email: `${userId}@example.test` })
  await admin.db.insert(sessions).values({
    id: userId,
    userId,
    token: userId,
    expiresAt: new Date(Date.now() + 3_600_000),
  })
  await admin.db.insert(tenantUsers).values({ id: memberId, tenantId, userId })
  await admin.db.insert(attachments).values({
    id: attachmentId,
    tenantId,
    kind: 'document',
    r2Key: `t/${tenantId}/${attachmentId}`,
    filename: 'a.docx',
    contentType: 'application/octet-stream',
    sizeBytes: 1,
  })
  await admin.db.insert(documents).values({ id: documentId, tenantId, key: 'D1', title: 'D' })
  await admin.db.insert(documentVersions).values({
    id: versionId,
    tenantId,
    documentId,
    version: 1,
    publishedAt: new Date(),
    docxAttachmentId: attachmentId,
  })
})
afterAll(async () => {
  try {
    // Deleting a file queues its stored object for removal, which needs the tenant's scope.
    await withTenant(app.db, tenantId, async (tx) => {
      await tx.delete(attachments)
      await tx.delete(storageObjectDeletionOutbox)
    })
    await admin.db.delete(tenants).where(eq(tenants.id, tenantId))
    await admin.db.delete(users).where(eq(users.id, userId))
  } finally {
    await app.sql.end()
    await admin.sql.end()
  }
})

const params = Promise.resolve({ id: documentId, versionId })
/** What the signed-in member can open of the published snapshot. */
async function opened() {
  const session = await getDocumentWriterSession(documentId, versionId)
  const download = await GET(new NextRequest('http://localhost/x?kind=docx'), { params })
  const changes = await ChangesPage({ params, searchParams: Promise.resolve({}) }).then(
    () => true,
    () => false,
  )
  const file = await withTenant(app.db, tenantId, (tx) =>
    wopiGrantCanAccessFile(tx, {
      attachmentId,
      tenantId,
      userId,
      target: 'document',
      targetId: documentId,
      audience: 'document',
      sessionId: userId,
      canWrite: false,
      activeRoleId: null,
    } as WopiGrant),
  )
  return { session: session.ok, download: download.status === 200, changes, file }
}

it('closes the old versions of a withdrawn document to readers', async () => {
  const setStatus = (status: 'published' | 'archived') =>
    admin.db.update(documents).set({ status }).where(eq(documents.id, documentId))

  signIn('documents.read')
  await setStatus('published')
  expect(await opened()).toEqual({ session: true, download: true, changes: true, file: true })
  await setStatus('archived')
  expect(await opened()).toEqual({ session: false, download: false, changes: false, file: false })

  signIn('documents.read', 'documents.manage')
  await admin.db.update(users).set({ isSuperAdmin: true }).where(eq(users.id, userId))
  expect(await opened()).toEqual({ session: true, download: true, changes: true, file: true })
})
