import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import type { RequestContext } from '@beaconhs/tenant'

const mocks = vi.hoisted(() => ({ context: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('next/headers', () => ({ headers: async () => new Headers() }))
vi.mock('@beaconhs/auth', () => ({
  getAuth: () => ({ api: { getSession: async () => ({ session: { id: 'session' } }) } }),
}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', () => ({ redirect: vi.fn() }))
vi.mock('@/lib/auth', () => ({ requireRequestContext: mocks.context }))
vi.mock('@/lib/active-tenant', () => ({ tenantIsActive: async () => true }))
vi.mock('@/lib/collabora', () => ({
  getCollaboraEditUrl: async () => 'https://office.test/edit',
  getCollaboraViewUrl: async () => 'https://office.test/view',
  buildEditorUrl: (url: string) => url,
  buildPresentationUrl: (url: string) => url,
}))

import { eq } from 'drizzle-orm'
import { createClient, withTenant } from '@beaconhs/db'
import {
  attachments,
  incidentAttachments,
  incidents,
  people,
  storageObjectDeletionOutbox,
  tenants,
  trainingContentItems,
  trainingCourseModules,
  trainingCourses,
  trainingEnrollments,
  trainingLessons,
  users,
} from '@beaconhs/db/schema'
import { PPTX_MIME_TYPE } from '@beaconhs/office/limits'
import { deleteLesson, importLessonPptx } from '../courses/[id]/studio/_actions'
import { deleteContentItem, importContentItemPptx } from '../library/_actions'
import { verifyWopiToken } from '@/lib/wopi'
import { wopiGrantCanAccessFile } from '@/lib/wopi-access'
import { getPptxEditorSession, getPptxLearnerPlaybackSession } from './_actions'

const url = process.env.DATABASE_URL
const adminUrl = process.env.SUPERADMIN_DATABASE_URL
for (const value of [url, adminUrl]) {
  if (!value || !['localhost', '127.0.0.1'].includes(new URL(value).hostname))
    throw new Error('Deck file tests require an isolated localhost database')
}
const app = createClient({ url, max: 2 })
const admin = createClient({ url: adminUrl, max: 2 })
const [tenantId, userId, incidentId, courseId, moduleId] = Array.from({ length: 5 }, () =>
  randomUUID(),
) as [string, string, string, string, string]
const db: RequestContext['db'] = (run) => withTenant(app.db, tenantId, run)
const only = <T>(rows: T[]): T => rows[0]!

const file = async () =>
  only(
    await admin.db
      .insert(attachments)
      .values({
        tenantId,
        kind: 'document',
        r2Key: `t/${tenantId}/${randomUUID()}`,
        contentType: PPTX_MIME_TYPE,
        sizeBytes: 1,
        filename: 'deck.pptx',
      })
      .returning(),
  ).id
const incidentFile = async () => {
  const attachmentId = await file()
  await admin.db.insert(incidentAttachments).values({ tenantId, incidentId, attachmentId })
  return attachmentId
}
const exists = async (id: string) =>
  (await admin.db.select().from(attachments).where(eq(attachments.id, id))).length === 1

const DECKS = {
  content_item: {
    table: trainingContentItems,
    create: async () =>
      only(
        await admin.db
          .insert(trainingContentItems)
          .values({ tenantId, kind: 'slides', title: 'Deck' })
          .returning(),
      ).id,
    adopt: (id: string, attachmentId: string) => importContentItemPptx(id, attachmentId),
    remove: (id: string) => deleteContentItem(id),
  },
  lesson: {
    table: trainingLessons,
    create: async () =>
      only(
        await admin.db
          .insert(trainingLessons)
          .values({ tenantId, courseId, moduleId, kind: 'slides', title: 'Deck' })
          .returning(),
      ).id,
    adopt: (id: string, attachmentId: string) => importLessonPptx(id, courseId, attachmentId),
    remove: (id: string) => deleteLesson(id, courseId),
  },
}

beforeAll(async () => {
  await admin.db.insert(tenants).values({ id: tenantId, slug: tenantId, name: 'Decks' })
  await admin.db.insert(users).values({ id: userId, name: 'U', email: `${userId}@example.test` })
  await admin.db.insert(incidents).values({
    id: incidentId,
    tenantId,
    reference: 'INC-1',
    title: 'Fall',
    type: 'near_miss',
    severity: 'no_injury',
    occurredAt: new Date(),
  })
  await admin.db.insert(trainingCourses).values({
    id: courseId,
    tenantId,
    code: 'C1',
    name: 'Course',
    deliveryType: 'self_paced',
  })
  await admin.db
    .insert(trainingCourseModules)
    .values({ id: moduleId, tenantId, courseId, title: 'Module' })
})
beforeEach(() =>
  mocks.context.mockResolvedValue({
    tenantId,
    userId,
    membership: null,
    personId: null,
    isSuperAdmin: false,
    permissions: new Set(['training.course.manage', 'incidents.read.all']),
    scopes: [],
    locale: 'en',
    db,
  }),
)
afterAll(async () => {
  await db(async (tx) => {
    await tx.delete(attachments)
    await tx.delete(storageObjectDeletionOutbox)
  })
  await admin.db.delete(tenants).where(eq(tenants.id, tenantId))
  await admin.db.delete(users).where(eq(users.id, userId))
  await app.sql.end()
  await admin.sql.end()
})

it.each(['content_item', 'lesson'] as const)(
  '%s: a deck owns only its own file',
  async (target) => {
    const deck = DECKS[target]
    const id = await deck.create()
    const foreign = await incidentFile()
    await expect(deck.adopt(id, foreign)).rejects.toThrow('Another record uses this PowerPoint')

    const own = await file()
    await deck.adopt(id, own)
    // Saving the same file again is not a conflict with itself.
    await deck.adopt(id, own)
    expect(await getPptxEditorSession(target, id)).toMatchObject({ ok: true })
    await deck.remove(id)
    expect(await exists(own)).toBe(false)
  },
)

it.each(['content_item', 'lesson'] as const)(
  '%s: a file adopted earlier from another record is neither edited nor deleted',
  async (target) => {
    const deck = DECKS[target]
    const id = await deck.create()
    const foreign = await incidentFile()
    await admin.db
      .update(deck.table)
      .set({ sourceAttachmentId: foreign })
      .where(eq(deck.table.id, id))

    expect(await getPptxEditorSession(target, id)).toEqual({ ok: false, error: 'shared_file' })
    await deck.remove(id)
    expect(await exists(foreign)).toBe(true)
  },
)

it('closes the deck of a deleted course, also to a session that is already open', async () => {
  const lessonId = await DECKS.lesson.create()
  const attachmentId = await file()
  await DECKS.lesson.adopt(lessonId, attachmentId)
  const person = only(
    await admin.db
      .insert(people)
      .values({ tenantId, userId, firstName: 'L', lastName: 'Earner' })
      .returning(),
  )
  const enrollment = only(
    await admin.db
      .insert(trainingEnrollments)
      .values({ tenantId, courseId, personId: person.id, status: 'in_progress' })
      .returning(),
  )
  const session = await getPptxLearnerPlaybackSession(lessonId, enrollment.id)
  if (!session.ok) throw new Error(session.error)
  const grant = verifyWopiToken(session.accessToken, attachmentId)!
  expect(await db((tx) => wopiGrantCanAccessFile(tx, grant))).toBe(true)

  await admin.db
    .update(trainingCourses)
    .set({ deletedAt: new Date() })
    .where(eq(trainingCourses.id, courseId))
  expect(await db((tx) => wopiGrantCanAccessFile(tx, grant))).toBe(false)
  expect(await getPptxLearnerPlaybackSession(lessonId, enrollment.id)).toEqual({
    ok: false,
    error: 'access_denied',
  })
})
