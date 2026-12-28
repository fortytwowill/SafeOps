import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { RequestContext } from '@beaconhs/tenant'
vi.mock('server-only', () => ({}))
vi.mock('@/lib/auth', () => ({ requireRequestContext: async () => null }))
import { eq } from 'drizzle-orm'
import { createClient, withTenant } from '@beaconhs/db'
import {
  attachments,
  briefRunDeliveries,
  briefRuns,
  briefs,
  caPhotos,
  documentAcknowledgments,
  documentAcknowledgmentSessions,
  documents,
  documentVersions,
  equipmentItems,
  equipmentLogEntries,
  correctiveActions,
  flowGates,
  formAutomations,
  formResponses,
  formResponseSteps,
  formTemplates,
  formTemplateVersions,
  hazidAssessmentAppResponses,
  hazidAssessmentPhotos,
  hazidAssessments,
  hazidAssessmentSignatures,
  hazidHazards,
  incidentAttachments,
  incidents,
  jobTitleTaskAcknowledgments,
  jobTitleTasks,
  journalEntries,
  journalEntryPhotos,
  orgUnits,
  people,
  personTitles,
  ppeIssues,
  ppeItems,
  ppeTypes,
  reportDefinitions,
  reportRuns,
  reportSchedules,
  storageObjectDeletionOutbox,
  tenants,
  tenantUsers,
  trainingClassAttendees,
  trainingClasses,
  trainingContentItems,
  trainingCourseFiles,
  trainingCourseModules,
  trainingCourses,
  trainingEnrollments,
  trainingLessonProgress,
  trainingLessons,
  trainingSkillAuthorities,
  trainingSkillTypeFiles,
  trainingSkillTypes,
  users,
} from '@beaconhs/db/schema'
import { canOpenAttachment } from './attachment-access'

const url = process.env.DATABASE_URL,
  adminUrl = process.env.SUPERADMIN_DATABASE_URL
for (const value of [url, adminUrl]) {
  if (!value || !['localhost', '127.0.0.1'].includes(new URL(value).hostname))
    throw new Error('Attachment owner tests require an isolated localhost database')
}
const app = createClient({ url, max: 2 }),
  admin = createClient({ url: adminUrl, max: 2 })
const db = admin.db
const tenantId = randomUUID(),
  siteId = randomUUID()
const mine = { user: randomUUID(), member: randomUUID(), person: randomUUID() }
const theirs = { user: randomUUID(), member: randomUUID(), person: randomUUID() }
const published = new Date('2026-01-05T12:00:00Z')

type Caller = [who: typeof mine, permissions?: string[], sites?: string[]]
/** Whether the caller may open the file. `mine` has no link to any record below. */
function opens(id: string, [who, permissions = [], sites]: Caller): Promise<boolean> {
  const db: RequestContext['db'] = (run) => withTenant(app.db, tenantId, run)
  const ctx: RequestContext = {
    tenantId,
    userId: who.user,
    membership: { id: who.member, displayName: 'Member' },
    personId: who.person,
    isSuperAdmin: false,
    permissions: new Set(permissions),
    scopes: sites ? [{ type: 'sites', siteIds: sites }] : [],
    timezone: 'America/Toronto',
    locale: 'en',
    defaultLocale: 'en',
    enabledLocales: ['en'],
    localeOverride: null,
    db,
  }
  return db((tx) => canOpenAttachment(ctx, tx, id))
}

async function upload(exif: Record<string, unknown> | null = null) {
  const id = randomUUID()
  await db.insert(attachments).values({
    id,
    tenantId,
    kind: 'document',
    r2Key: `t/${tenantId}/${id}`,
    contentType: 'application/pdf',
    sizeBytes: 1,
    filename: 'file',
    exif,
  })
  return id
}
const only = <T>(rows: T[]): T => rows[0]!

async function document(values: Partial<typeof documents.$inferInsert> = {}) {
  return only(
    await db
      .insert(documents)
      .values({ tenantId, key: randomUUID(), title: 'Manual', status: 'published', ...values })
      .returning(),
  ).id
}
async function version(documentId: string, values: Partial<typeof documentVersions.$inferInsert>) {
  return only(
    await db
      .insert(documentVersions)
      .values({ tenantId, documentId, version: 1, publishedAt: published, ...values })
      .returning(),
  ).id
}
/** A stored brief PDF about journals and incidents, produced for `theirs`. */
async function briefRun(id: string, delivery: unknown = null, deliveredTo?: string) {
  const briefId = only(
    await db
      .insert(briefs)
      .values({ tenantId, name: 'Brief', spec: {} } as unknown as typeof briefs.$inferInsert)
      .returning(),
  ).id
  const run = only(
    await db
      .insert(briefRuns)
      .values({
        tenantId,
        briefId,
        trigger: 'manual',
        briefName: 'Brief',
        specVersion: 1,
        specSnapshot: {
          sources: [
            { key: 'journals.entries', params: {} },
            { key: 'incidents', params: {} },
          ],
        },
        runAsTenantUserId: theirs.member,
        delivery,
        windowStart: published,
        windowEnd: new Date(published.getTime() + 1),
        windowLabel: 'Day',
        timezone: 'UTC',
        pdfAttachmentId: id,
      } as unknown as typeof briefRuns.$inferInsert)
      .returning(),
  )
  if (deliveredTo)
    await db
      .insert(briefRunDeliveries)
      .values({ tenantId, runId: run.id, recipientEmail: deliveredTo })
}

/** A stored report PDF, produced for `theirs` from one data source. */
async function reportRun(
  id: string,
  entity: string,
  {
    columns = ['status'],
    filterField = 'title',
    recipientUserIds = [],
  }: { columns?: string[]; filterField?: string; recipientUserIds?: string[] } = {},
) {
  const definitionId = only(
    await db
      .insert(reportDefinitions)
      .values({
        tenantId,
        slug: randomUUID(),
        name: 'Report',
        category: 'custom',
        query: {},
        layout: {},
      } as unknown as typeof reportDefinitions.$inferInsert)
      .returning(),
  ).id
  const scheduleId = only(
    await db
      .insert(reportSchedules)
      .values({
        tenantId,
        definitionId,
        name: 'Weekly',
        cadence: 'daily',
        hour: 6,
        minute: 0,
        runAsTenantUserId: theirs.member,
      } as typeof reportSchedules.$inferInsert)
      .returning(),
  ).id
  await db.insert(reportRuns).values({
    tenantId,
    scheduleId,
    scheduledFor: published,
    trigger: 'manual',
    requestSnapshot: {
      definition: { query: { entity, mode: 'rows', columns }, layout: {} },
      filters: {
        combinator: 'and',
        rules: [{ combinator: 'or', rules: [{ field: filterField, op: 'is_not_null' }] }],
      },
      recipientUserIds,
      runAsTenantUserId: theirs.member,
    },
    pdfAttachmentId: id,
  } as unknown as typeof reportRuns.$inferInsert)
}

async function acknowledgment(signatureAttachmentId: string, inSession: boolean) {
  const documentId = await document()
  const versionId = await version(documentId, {})
  const sessionId = inSession
    ? only(
        await db
          .insert(documentAcknowledgmentSessions)
          .values({ tenantId, documentId, versionId })
          .returning(),
      ).id
    : null
  await db.insert(documentAcknowledgments).values({
    tenantId,
    documentId,
    versionId,
    sessionId,
    personId: theirs.person,
    signatureAttachmentId,
  })
}
async function equipment(values: Partial<typeof equipmentItems.$inferInsert> = {}) {
  return only(
    await db
      .insert(equipmentItems)
      .values({
        tenantId,
        assetTag: randomUUID(),
        qrToken: randomUUID(),
        name: 'Lift',
        currentSiteOrgUnitId: siteId,
        currentHolderPersonId: theirs.person,
        ...values,
      })
      .returning(),
  ).id
}
/** A course with one lesson; `theirs` is enrolled in it. */
async function lesson(values: Partial<typeof trainingLessons.$inferInsert> = {}) {
  const courseId = only(
    await db
      .insert(trainingCourses)
      .values({ tenantId, code: randomUUID(), name: 'Course', deliveryType: 'self_paced' })
      .returning(),
  ).id
  const moduleId = only(
    await db
      .insert(trainingCourseModules)
      .values({ tenantId, courseId, title: 'Module' })
      .returning(),
  ).id
  const lessonId = only(
    await db
      .insert(trainingLessons)
      .values({ tenantId, courseId, moduleId, title: 'Lesson', kind: 'file', ...values })
      .returning(),
  ).id
  const enrollmentId = only(
    await db
      .insert(trainingEnrollments)
      .values({ tenantId, courseId, personId: theirs.person })
      .returning(),
  ).id
  return { courseId, lessonId, enrollmentId }
}
async function contentItem(values: Partial<typeof trainingContentItems.$inferInsert>) {
  return only(
    await db
      .insert(trainingContentItems)
      .values({ tenantId, title: 'Item', kind: 'file', ...values })
      .returning(),
  ).id
}
type ResponseValues = Partial<typeof formResponses.$inferInsert>
/** An app response filled in by `theirs` at the site. */
async function formResponse(
  values: ResponseValues = {},
  template: Partial<typeof formTemplates.$inferInsert> = {},
) {
  const templateId = only(
    await db
      .insert(formTemplates)
      .values({ tenantId, key: randomUUID(), name: 'App', status: 'published', ...template })
      .returning(),
  ).id
  const templateVersionId = only(
    await db
      .insert(formTemplateVersions)
      .values({
        tenantId,
        templateId,
        version: 1,
        schema: {} as typeof formTemplateVersions.$inferInsert.schema,
      })
      .returning(),
  ).id
  const response = only(
    await db
      .insert(formResponses)
      .values({
        tenantId,
        templateId,
        templateVersionId,
        status: 'submitted',
        submittedBy: theirs.member,
        siteOrgUnitId: siteId,
        ...values,
      })
      .returning(),
  )
  return { id: response.id, templateId }
}
/** The answers of a photo field, a repeating section and a signature field. */
const photoAnswer = (id: string) => ({ site_photos: { attachments: [{ attachmentId: id }] } })
const answers: Record<string, (id: string) => ResponseValues> = {
  'photo answer in a form response': (id) => ({ data: photoAnswer(id) }),
  'photo in a repeating section of a form response': (id) => ({
    data: { rows: [{ note: 'x' }, { photo: photoAnswer(id).site_photos }] },
  }),
  'signature answer in a form response': (id) => ({
    data: { sign: { attachmentId: id, url: '' } },
  }),
  'photo in a saved draft': (id) => ({
    status: 'draft',
    draftData: { values: photoAnswer(id), rows: {} },
  }),
  'photo of an external form': (id) => ({
    captureMode: 'external',
    data: { __externalPhotoIds: [id] },
  }),
}

async function assessmentPhoto() {
  const attachmentId = await upload()
  const assessmentId = only(
    await db
      .insert(hazidAssessments)
      .values({
        tenantId,
        reference: randomUUID(),
        occurredAt: published,
        reportedByTenantUserId: theirs.member,
      })
      .returning(),
  ).id
  await db.insert(hazidAssessmentPhotos).values({ tenantId, assessmentId, attachmentId })
  return { attachmentId, assessmentId }
}

const nobodySpecial: Caller = [mine]
const reader: Caller = [mine, ['documents.read']]
const documentManager: Caller = [mine, ['documents.manage']]
const trainingManager: Caller = [mine, ['training.course.manage']]
const instructor: Caller = [mine, ['training.class.manage']]
const learner: Caller = [theirs]
const equipmentAccess = {
  refused: [nobodySpecial, [mine, ['equipment.read.site'], [randomUUID()]]] as Caller[],
  allowed: [
    [theirs],
    [mine, ['equipment.read.all']],
    [mine, ['equipment.read.site'], [siteId]],
  ] as Caller[],
}

const formAccess = {
  refused: [
    nobodySpecial,
    [mine, ['forms.response.read.self']],
    [mine, ['forms.response.read.site'], [randomUUID()]],
  ] as Caller[],
  allowed: [
    [theirs],
    [mine, ['forms.response.read.all']],
    [mine, ['forms.response.read.site'], [siteId]],
  ] as Caller[],
}

type Case = { attach: (id: string) => Promise<unknown>; refused: Caller[]; allowed: Caller[] }
const CASES: Record<string, Case> = {
  'working copy of a document': {
    attach: (id) => document({ sourceAttachmentId: id }),
    refused: [nobodySpecial, reader],
    allowed: [documentManager],
  },
  ...Object.fromEntries(
    (
      [
        'contentAttachmentId',
        'docxAttachmentId',
        'pdfAttachmentId',
        'bodyPdfAttachmentId',
        'bookPdfAttachmentId',
      ] as const
    ).map((column) => [
      `published document version (${column})`,
      {
        attach: async (id: string) => version(await document(), { [column]: id }),
        refused: [nobodySpecial],
        allowed: [reader, documentManager],
      },
    ]),
  ),
  'unpublished document version': {
    attach: async (id) => version(await document(), { pdfAttachmentId: id, publishedAt: null }),
    refused: [nobodySpecial, reader],
    allowed: [documentManager],
  },
  'version of a draft document': {
    attach: async (id) => version(await document({ status: 'draft' }), { pdfAttachmentId: id }),
    refused: [nobodySpecial, reader],
    allowed: [documentManager],
  },
  'version of a deleted document': {
    attach: async (id) =>
      version(await document({ deletedAt: published }), { pdfAttachmentId: id }),
    refused: [nobodySpecial, reader, documentManager],
    allowed: [],
  },
  'document signature': {
    attach: (id) => acknowledgment(id, false),
    refused: [nobodySpecial, reader, [mine, ['documents.read', 'documents.signoff']]],
    allowed: [documentManager],
  },
  'group sign-off signature': {
    attach: (id) => acknowledgment(id, true),
    refused: [nobodySpecial, reader],
    allowed: [documentManager, [mine, ['documents.read', 'documents.signoff']]],
  },
  'equipment photo': {
    attach: (id) => equipment({ photoAttachmentId: id }),
    ...equipmentAccess,
  },
  'equipment manual': {
    attach: (id) => equipment({ manualAttachmentId: id }),
    ...equipmentAccess,
  },
  'photo of deleted equipment': {
    attach: (id) => equipment({ photoAttachmentId: id, deletedAt: published }),
    refused: [nobodySpecial, [mine, ['equipment.read.all']]],
    allowed: [[mine, ['equipment.read.all', 'equipment.manage']]],
  },
  'equipment log entry file': {
    attach: async (id) =>
      db.insert(equipmentLogEntries).values({
        tenantId,
        equipmentItemId: await equipment(),
        entryDate: '2026-01-05',
        details: 'Oil change',
        attachmentId: id,
      }),
    ...equipmentAccess,
  },
  'PPE receipt signature': {
    attach: async (id) => {
      const typeId = only(
        await db
          .insert(ppeTypes)
          .values({ tenantId, name: randomUUID(), category: 'fall_protection' })
          .returning(),
      ).id
      const itemId = only(
        await db
          .insert(ppeItems)
          .values({
            tenantId,
            typeId,
            status: 'issued',
            currentHolderPersonId: theirs.person,
          })
          .returning(),
      ).id
      await db.insert(ppeIssues).values({
        tenantId,
        itemId,
        action: 'issue',
        issuedByTenantUserId: theirs.member,
        receiptSignatureAttachmentId: id,
      })
    },
    refused: [nobodySpecial],
    allowed: [[theirs], [mine, ['ppe.read.all']]],
  },
  'saved signature of a person': {
    attach: (id) =>
      db.update(people).set({ signatureAttachmentId: id }).where(eq(people.id, theirs.person)),
    refused: [nobodySpecial],
    allowed: [[theirs], [mine, ['admin.org.manage']]],
  },
  'job title task signature': {
    attach: async (id) => {
      const titleId = only(
        await db.insert(personTitles).values({ tenantId, name: randomUUID() }).returning(),
      ).id
      const taskId = only(
        await db.insert(jobTitleTasks).values({ tenantId, titleId, task: 'Lift' }).returning(),
      ).id
      await db
        .insert(jobTitleTaskAcknowledgments)
        .values({ tenantId, taskId, personId: theirs.person, signatureAttachmentId: id })
    },
    refused: [nobodySpecial],
    allowed: [[theirs], [mine, ['admin.org.manage']]],
  },
  'hazard library photo': {
    attach: (id) =>
      db.insert(hazidHazards).values({ tenantId, name: 'Fall', photoAttachmentId: id }),
    refused: [nobodySpecial],
    allowed: [[mine, ['admin.settings.manage']]],
  },
  'lesson file': {
    attach: (id) => lesson({ attachmentId: id }),
    refused: [nobodySpecial],
    allowed: [learner, trainingManager, instructor],
  },
  'deleted lesson file': {
    attach: (id) => lesson({ attachmentId: id, deletedAt: published }),
    refused: [nobodySpecial, learner, instructor],
    allowed: [trainingManager],
  },
  'lesson PowerPoint master': {
    attach: (id) => lesson({ sourceAttachmentId: id }),
    refused: [nobodySpecial, learner],
    allowed: [trainingManager, instructor],
  },
  'library file used in a lesson': {
    attach: async (id) => lesson({ contentItemId: await contentItem({ attachmentId: id }) }),
    refused: [nobodySpecial],
    allowed: [learner, trainingManager, instructor],
  },
  'library PowerPoint master used in a lesson': {
    attach: async (id) => lesson({ contentItemId: await contentItem({ sourceAttachmentId: id }) }),
    refused: [nobodySpecial, learner],
    allowed: [trainingManager, instructor],
  },
  'unused library file': {
    attach: (id) => contentItem({ attachmentId: id }),
    refused: [nobodySpecial, learner, instructor],
    allowed: [trainingManager],
  },
  'course file': {
    attach: async (id) =>
      db
        .insert(trainingCourseFiles)
        .values({ tenantId, courseId: (await lesson()).courseId, attachmentId: id }),
    refused: [nobodySpecial, learner],
    allowed: [trainingManager],
  },
  'skill type file': {
    attach: async (id) => {
      const authorityId = only(
        await db.insert(trainingSkillAuthorities).values({ tenantId, name: 'Body' }).returning(),
      ).id
      const skillTypeId = only(
        await db
          .insert(trainingSkillTypes)
          .values({ tenantId, authorityId, name: randomUUID() })
          .returning(),
      ).id
      await db
        .insert(trainingSkillTypeFiles)
        .values({ tenantId, skillTypeId, attachmentId: id, label: 'File', kind: 'other' })
    },
    refused: [nobodySpecial],
    allowed: [trainingManager],
  },
  'practical evaluation signature': {
    attach: async (id) => {
      const { lessonId, enrollmentId } = await lesson()
      await db.insert(trainingLessonProgress).values({
        tenantId,
        enrollmentId,
        lessonId,
        personId: theirs.person,
        evaluationSignatureAttachmentId: id,
      })
    },
    refused: [nobodySpecial, instructor],
    allowed: [learner, trainingManager],
  },
  ...Object.fromEntries(
    Object.entries(answers).map(([name, answer]) => [
      name,
      { attach: (id: string) => formResponse(answer(id)), ...formAccess },
    ]),
  ),
  // Through the application's own role, as a save in the app does.
  'photo added to a form response later': {
    attach: async (id) => {
      const response = await formResponse()
      await withTenant(app.db, tenantId, (tx) =>
        tx
          .update(formResponses)
          .set({ data: photoAnswer(id) })
          .where(eq(formResponses.id, response.id)),
      )
    },
    ...formAccess,
  },
  'form response PDF': {
    attach: (id) => formResponse({ pdfAttachmentId: id }),
    ...formAccess,
  },
  'form response about a person': {
    attach: (id) =>
      formResponse({ submittedBy: null, subjectPersonId: theirs.person, data: photoAnswer(id) }),
    ...formAccess,
  },
  'form step signature': {
    attach: async (id) =>
      db.insert(formResponseSteps).values({
        tenantId,
        responseId: (await formResponse()).id,
        stepKey: 'review',
        sequence: 0,
        signatureAttachmentId: id,
      }),
    ...formAccess,
  },
  'form approval signature': {
    attach: async (id) => {
      const response = await formResponse()
      const flowId = only(
        await db
          .insert(formAutomations)
          .values({
            tenantId,
            subjectType: 'form_template',
            templateId: response.templateId,
            name: 'Approval',
            graph: { schemaVersion: 1, nodes: [], edges: [] },
          })
          .returning(),
      ).id
      await db.insert(flowGates).values({
        tenantId,
        subjectType: 'form_template',
        subjectId: response.id,
        flowId,
        nodeId: 'gate',
        title: 'Approve',
        signatureAttachmentId: id,
      })
    },
    ...formAccess,
  },
  'corrective action approval signature': {
    attach: async (id) => {
      const caId = only(
        await db
          .insert(correctiveActions)
          .values({
            tenantId,
            reference: randomUUID(),
            title: 'Repair',
            ownerTenantUserId: theirs.member,
          })
          .returning(),
      ).id
      const flowId = only(
        await db
          .insert(formAutomations)
          .values({
            tenantId,
            subjectType: 'module',
            subjectKey: 'corrective-actions',
            name: 'Approval',
            graph: { schemaVersion: 1, nodes: [], edges: [] },
          })
          .returning(),
      ).id
      await db.insert(flowGates).values({
        tenantId,
        subjectType: 'module',
        subjectKey: 'corrective-actions',
        subjectId: caId,
        flowId,
        nodeId: 'gate',
        title: 'Approve',
        signatureAttachmentId: id,
      })
    },
    refused: [nobodySpecial],
    allowed: [[theirs], [mine, ['ca.read.all']]],
  },
  'form response of an app limited to a role': {
    attach: (id) => formResponse({ data: photoAnswer(id) }, { allowedRoles: ['foreman'] }),
    refused: [nobodySpecial, [theirs], [mine, ['forms.response.read.all']]],
    allowed: [[mine, ['forms.response.read.all', 'forms.template.create']]],
  },
  'deleted form response': {
    attach: (id) => formResponse({ data: photoAnswer(id), deletedAt: published }),
    refused: [nobodySpecial, [theirs], [mine, ['forms.response.read.all']]],
    allowed: [],
  },
  'report run PDF': {
    attach: (id) => reportRun(id, 'incidents'),
    refused: [nobodySpecial],
    allowed: [[mine, ['reports.read', 'incidents.read.all']]],
  },
  'report run PDF with a column outside the reader’s catalogue': {
    attach: (id) => reportRun(id, 'incidents', { columns: ['status', 'withheld_column'] }),
    refused: [nobodySpecial, [mine, ['reports.read', 'incidents.read.all']]],
    allowed: [[theirs, ['reports.read']]],
  },
  'report run PDF filtered on a column outside the reader’s catalogue': {
    attach: (id) => reportRun(id, 'incidents', { filterField: 'withheld_column' }),
    refused: [[mine, ['reports.read', 'incidents.read.all']]],
    allowed: [[theirs, ['reports.read']]],
  },
  'report run PDF of an app the reader cannot open': {
    attach: (id) => reportRun(id, `form_responses:${randomUUID()}`),
    refused: [nobodySpecial, [mine, ['reports.read']], [theirs]],
    allowed: [[theirs, ['reports.read']]],
  },
  'report run PDF sent to the reader': {
    attach: (id) =>
      reportRun(id, `form_responses:${randomUUID()}`, { recipientUserIds: [mine.user] }),
    refused: [nobodySpecial],
    allowed: [[mine, ['reports.read']]],
  },
  'brief run PDF': {
    attach: (id) => briefRun(id),
    refused: [
      nobodySpecial,
      [mine, ['briefs.read']],
      [mine, ['briefs.manage']],
      [mine, ['briefs.read', 'journals.read.site', 'incidents.read.all'], [siteId]],
      [mine, ['journals.read.all', 'incidents.read.all']],
    ],
    allowed: [
      [mine, ['briefs.read', 'journals.read.all', 'incidents.read.all']],
      [theirs, ['briefs.read']],
    ],
  },
  'brief run PDF addressed to the reader': {
    attach: (id) => briefRun(id, { userIds: [mine.user], groupIds: [], emails: [] }),
    refused: [nobodySpecial],
    allowed: [[mine, ['briefs.read']]],
  },
  'brief run PDF delivered to the reader through a group': {
    attach: (id) => briefRun(id, null, `${mine.user}@EXAMPLE.test`),
    refused: [nobodySpecial],
    allowed: [[mine, ['briefs.read']]],
  },
}

beforeAll(async () => {
  await db.insert(tenants).values({ id: tenantId, slug: tenantId, name: 'File owners' })
  await db.insert(orgUnits).values({ id: siteId, tenantId, level: 'site', name: 'Site' })
  for (const who of [mine, theirs]) {
    await db
      .insert(users)
      .values({ id: who.user, name: 'Person', email: `${who.user}@example.test` })
    await db
      .insert(tenantUsers)
      .values({ id: who.member, tenantId, userId: who.user, status: 'active' })
    await db
      .insert(people)
      .values({ id: who.person, tenantId, firstName: 'A', lastName: 'B', userId: who.user })
  }
})
afterAll(async () => {
  try {
    // Deleting a file queues its stored object for removal, which needs the tenant's scope.
    await withTenant(app.db, tenantId, async (tx) => {
      await tx.delete(jobTitleTaskAcknowledgments)
      await tx.delete(attachments)
      await tx.delete(storageObjectDeletionOutbox)
    })
    await db.delete(tenants).where(eq(tenants.id, tenantId))
    for (const who of [mine, theirs]) await db.delete(users).where(eq(users.id, who.user))
  } finally {
    await app.sql.end()
    await admin.sql.end()
  }
})

describe('files follow the page of the record that owns them', () => {
  it.each(Object.entries(CASES))('%s', async (_name, { attach, refused, allowed }) => {
    const id = await upload()
    await attach(id)
    for (const caller of refused)
      expect([caller[1], await opens(id, caller)]).toEqual([caller[1], false])
    for (const caller of allowed)
      expect([caller[1], await opens(id, caller)]).toEqual([caller[1], true])
  })

  it('equipment file listed on the Files tab', async () => {
    const id = await upload({ equipmentId: await equipment() })
    for (const caller of equipmentAccess.refused) expect(await opens(id, caller)).toBe(false)
    for (const caller of equipmentAccess.allowed) expect(await opens(id, caller)).toBe(true)
  })

  it('ignores file details that are not an equipment id', async () => {
    expect(await opens(await upload({ equipmentId: 'Lift 4' }), nobodySpecial)).toBe(true)
  })

  it('keeps what every member can see open: profile photos and class signatures', async () => {
    const photo = await upload()
    await db.update(people).set({ photoAttachmentId: photo }).where(eq(people.id, theirs.person))
    expect(await opens(photo, nobodySpecial)).toBe(true)

    const signature = await upload()
    const { courseId } = await lesson()
    const classId = only(
      await db
        .insert(trainingClasses)
        .values({ tenantId, courseId, title: 'Class', startsAt: published, endsAt: published })
        .returning(),
    ).id
    await db
      .insert(trainingClassAttendees)
      .values({ tenantId, classId, personId: theirs.person, signatureAttachmentId: signature })
    expect(await opens(signature, nobodySpecial)).toBe(true)
  })

  it('opens a profile photo that is also attached to a record the caller cannot see', async () => {
    const id = await upload()
    const incidentId = only(
      await db
        .insert(incidents)
        .values({
          tenantId,
          reference: randomUUID(),
          title: 'Fall',
          type: 'injury',
          severity: 'no_injury',
          occurredAt: published,
          reportedByTenantUserId: theirs.member,
        })
        .returning(),
    ).id
    await db.insert(incidentAttachments).values({ tenantId, incidentId, attachmentId: id })
    expect(await opens(id, nobodySpecial)).toBe(false)
    await db.update(people).set({ photoAttachmentId: id }).where(eq(people.id, theirs.person))
    expect(await opens(id, nobodySpecial)).toBe(true)
  })

  it.each(['incident', 'journal entry', 'corrective action'])(
    'closes the file of a deleted %s, also to its owner',
    async (kind) => {
      const id = await upload()
      const own = { tenantId, reference: randomUUID(), title: 'Record' }
      if (kind === 'incident') {
        const [row] = await db
          .insert(incidents)
          .values({
            ...own,
            type: 'injury',
            severity: 'no_injury',
            occurredAt: published,
            reportedByTenantUserId: theirs.member,
          })
          .returning()
        await db
          .insert(incidentAttachments)
          .values({ tenantId, incidentId: row!.id, attachmentId: id })
        expect(await opens(id, [theirs])).toBe(true)
        await db.update(incidents).set({ deletedAt: published }).where(eq(incidents.id, row!.id))
      } else if (kind === 'journal entry') {
        const [row] = await db
          .insert(journalEntries)
          .values({
            ...own,
            entryDate: '2026-01-05',
            personId: theirs.person,
            createdByTenantUserId: theirs.member,
          })
          .returning()
        await db.insert(journalEntryPhotos).values({ tenantId, entryId: row!.id, attachmentId: id })
        expect(await opens(id, [theirs])).toBe(true)
        await db
          .update(journalEntries)
          .set({ deletedAt: published })
          .where(eq(journalEntries.id, row!.id))
      } else {
        const [row] = await db
          .insert(correctiveActions)
          .values({ ...own, ownerTenantUserId: theirs.member })
          .returning()
        await db.insert(caPhotos).values({ tenantId, caId: row!.id, attachmentId: id })
        expect(await opens(id, [theirs])).toBe(true)
        await db
          .update(correctiveActions)
          .set({ deletedAt: published })
          .where(eq(correctiveActions.id, row!.id))
      }
      expect(await opens(id, [theirs])).toBe(false)
      expect(await opens(id, nobodySpecial)).toBe(false)
    },
  )

  it('keeps a photo with its form response after the answer is cleared', async () => {
    const id = await upload()
    const response = await formResponse({ data: photoAnswer(id) })
    await db.update(formResponses).set({ data: {} }).where(eq(formResponses.id, response.id))
    expect(await opens(id, nobodySpecial)).toBe(false)
    expect(await opens(id, [theirs])).toBe(true)
  })

  it('saves answers that name a file that is missing or is not a file id', async () => {
    const { id } = await formResponse({
      data: { a: { attachmentId: randomUUID() }, b: { attachmentId: 'x' }, c: { attachmentId: 1 } },
    })
    expect(id).toBeTruthy()
  })

  it('shows the photos of an app in a hazard assessment with the assessment', async () => {
    const { assessmentId } = await assessmentPhoto()
    const id = await upload()
    const response = await formResponse({ data: photoAnswer(id) })
    await db.insert(hazidAssessmentAppResponses).values({
      tenantId,
      assessmentId,
      templateId: response.templateId,
      responseId: response.id,
    })
    expect(await opens(id, nobodySpecial)).toBe(false)
    expect(await opens(id, [mine, ['hazid.read.all']])).toBe(true)
  })

  it('shows hazard assessment photos to a crew member while their signature is requested', async () => {
    const { attachmentId, assessmentId } = await assessmentPhoto()
    const answerPhotoId = await upload()
    const response = await formResponse({ data: photoAnswer(answerPhotoId) })
    await db.insert(hazidAssessmentAppResponses).values({
      tenantId,
      assessmentId,
      templateId: response.templateId,
      responseId: response.id,
    })
    const open = async () => [
      await opens(attachmentId, nobodySpecial),
      await opens(answerPhotoId, nobodySpecial),
    ]
    expect(await open()).toEqual([false, false])
    const signatureId = only(
      await db
        .insert(hazidAssessmentSignatures)
        .values({
          tenantId,
          assessmentId,
          personId: mine.person,
          signatureType: 'internal',
          requestId: randomUUID(),
          requestedAt: new Date(),
          requestExpiresAt: new Date(Date.now() + 3_600_000),
        })
        .returning(),
    ).id
    await db
      .update(hazidAssessments)
      .set({ signingFrozenAt: new Date() })
      .where(eq(hazidAssessments.id, assessmentId))
    expect(await open()).toEqual([true, true])
    await db
      .update(hazidAssessmentSignatures)
      .set({ requestExpiresAt: new Date(0) })
      .where(eq(hazidAssessmentSignatures.id, signatureId))
    expect(await open()).toEqual([false, false])
  })
})
