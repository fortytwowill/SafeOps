import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { RequestContext } from '@beaconhs/tenant'
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/auth', () => ({ requireRequestContext: async () => current }))
const analyzed = vi.hoisted(() => vi.fn())
vi.mock('@/lib/ai-config', () => ({ getTenantAiConfig: async () => ({}) }))
vi.mock('@/app/(app)/apps/_lib/analyze-photos', () => ({ analyzePhotoAttachments: analyzed }))
vi.mock('@/i18n/generated.server', () => ({
  getGeneratedValueTranslations: async () => (value: string) => value,
}))
import { eq } from 'drizzle-orm'
import { createClient, withTenant } from '@beaconhs/db'
import {
  attachments,
  caPhotos,
  correctiveActions,
  equipmentItems,
  formResponses,
  formTemplates,
  formTemplateVersions,
  hazidAssessmentAppResponses,
  hazidAssessmentPhotos,
  hazidAssessments,
  hazidAssessmentTypeApps,
  hazidAssessmentTypes,
  incidentAttachments,
  incidents,
  inspectionRecordAttachments,
  inspectionRecords,
  inspectionTypes,
  journalEntries,
  journalEntryPhotos,
  orgUnits,
  people,
  personFiles,
  storageObjectDeletionOutbox,
  tenants,
  tenantUsers,
  trainingCourseFiles,
  trainingCourses,
  users,
  type FormSchemaV1,
} from '@beaconhs/db/schema'
import { saveDraftRequest } from '@/app/(app)/apps/_lib/draft-persistence'
import { saveAppRecordEdits } from '@/app/(app)/apps/_lib/record-edits'
import { analyzePhotos } from '@/app/(app)/apps/templates/[id]/fill/actions'
import { attachCaPhotos } from '@/app/(app)/corrective-actions/_actions'
import { setEquipmentPhoto } from '@/app/(app)/equipment/_actions'
import { attachPhotos, captureExternalAssessmentApp } from '@/app/(app)/hazard-assessments/_actions'
import { attachJournalPhotos } from '@/app/(app)/journals/_actions'
import { addPersonFile } from '@/app/(app)/people/_actions/files'
import { addCourseFile } from '@/app/(app)/training/courses/[id]/studio/_actions'
import { createBuilderAppResponse, updateBuilderAppResponse } from './api/builder-apps'
import { canOpenAttachment } from './attachment-access'
import { attachmentUrl } from './attachment-url'
import { submitFormResponseLifecycle } from './forms/form-response-lifecycle'

const url = process.env.DATABASE_URL,
  adminUrl = process.env.SUPERADMIN_DATABASE_URL
for (const value of [url, adminUrl])
  if (!value || !['localhost', '127.0.0.1'].includes(new URL(value).hostname))
    throw new Error('Attachment linking tests require an isolated localhost database')
const app = createClient({ url, max: 4 }),
  admin = createClient({ url: adminUrl, max: 2 })
const db = admin.db
const tenantId = randomUUID(),
  siteId = randomUUID()
const mine = { user: randomUUID(), member: randomUUID(), person: randomUUID() }
const theirs = { user: randomUUID(), member: randomUUID(), person: randomUUID() }
const when = new Date('2026-01-05T12:00:00Z')

let current: RequestContext
function as(who: typeof mine, ...permissions: string[]): RequestContext {
  current = {
    tenantId,
    userId: who.user,
    membership: { id: who.member, displayName: 'Member' },
    personId: who.person,
    isSuperAdmin: false,
    permissions: new Set(permissions),
    scopes: [],
    timezone: 'America/Toronto',
    locale: 'en',
    defaultLocale: 'en',
    enabledLocales: ['en'],
    localeOverride: null,
    db: (run) => withTenant(app.db, tenantId, run),
  }
  return current
}
const filler = () => as(mine, 'forms.response.create')
const opens = (ctx: RequestContext, id: string) => ctx.db((tx) => canOpenAttachment(ctx, tx, id))
const only = <T>(rows: T[]): T => rows[0]!

async function upload(kind: 'image' | 'document' = 'image') {
  const id = randomUUID()
  await db.insert(attachments).values({
    id,
    tenantId,
    kind,
    r2Key: `t/${tenantId}/${id}`,
    contentType: kind === 'image' ? 'image/png' : 'application/pdf',
    sizeBytes: 1,
    filename: 'file',
    uploadedBy: mine.user,
  })
  return id
}
/** A photo of an incident that only `theirs` can see. */
async function restrictedPhoto() {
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
        occurredAt: when,
        reportedByTenantUserId: theirs.member,
      })
      .returning(),
  ).id
  await db.insert(incidentAttachments).values({ tenantId, incidentId, attachmentId: id })
  return id
}

const schema: FormSchemaV1 = {
  schemaVersion: 1,
  title: { en: 'App' },
  sections: [
    {
      id: 'main',
      fields: [
        { id: 'note', type: 'text', label: { en: 'Note' } },
        { id: 'site_photos', type: 'photo', label: { en: 'Photos' } },
      ],
    },
    {
      id: 'rows',
      repeating: true,
      fields: [{ id: 'row_photos', type: 'photo', label: { en: 'Photos' } }],
    },
  ],
  workflow: {
    steps: [{ key: 'submit', title: { en: 'Submit' }, assignee: { type: 'role', role: 'worker' } }],
  },
}
const photos = (...ids: string[]) => ({
  attachments: ids.map((id) => ({
    attachmentId: id,
    filename: 'file',
    contentType: 'image/png',
    url: attachmentUrl(id),
  })),
})
let templateId = ''
async function template(values: Partial<typeof formTemplates.$inferInsert> = {}) {
  const id = only(
    await db
      .insert(formTemplates)
      .values({ tenantId, key: randomUUID(), name: 'App', status: 'published', ...values })
      .returning(),
  ).id
  await db
    .insert(formTemplateVersions)
    .values({ tenantId, templateId: id, version: 1, schema, publishedAt: when })
  return id
}
async function response(values: Partial<typeof formResponses.$inferInsert> = {}) {
  const [version] = await db
    .select()
    .from(formTemplateVersions)
    .where(eq(formTemplateVersions.templateId, templateId))
  return only(
    await db
      .insert(formResponses)
      .values({
        tenantId,
        templateId,
        templateVersionId: version!.id,
        status: 'draft',
        submittedBy: mine.member,
        ...values,
      })
      .returning(),
  ).id
}
/** Autosaves of one draft, in order, as the fill page sends them. */
function draft(ctx: RequestContext, responseId: string = randomUUID(), create = true) {
  const clientSessionId = randomUUID()
  let sequence = 0,
    revision = 0
  const save = async (values: Record<string, unknown>, rows = {}) => {
    const result = await saveDraftRequest(ctx, {
      scope: 'test',
      responseId,
      values,
      rows,
      stepIndex: 0,
      clientSessionId,
      clientSequence: ++sequence,
      baseRevision: revision,
      ...(create ? { create: { templateId, complianceObligationId: null } } : {}),
    })
    if (result.ok) revision = result.revision
    return result
  }
  return { responseId, save }
}
const apiApp = () => ({
  id: templateId,
  key: 'app',
  name: 'App',
  description: null,
  category: null,
  kind: 'form',
  version: 1,
  schema,
})
const NOT_FOUND = 'Uploaded attachment not found.'

async function journal() {
  return only(
    await db
      .insert(journalEntries)
      .values({ tenantId, reference: randomUUID(), personId: mine.person, entryDate: '2026-01-05' })
      .returning(),
  ).id
}
async function assessment(member: string, values = {}) {
  return only(
    await db
      .insert(hazidAssessments)
      .values({
        tenantId,
        reference: randomUUID(),
        occurredAt: when,
        reportedByTenantUserId: member,
        ...values,
      })
      .returning(),
  ).id
}

beforeAll(async () => {
  await db.insert(tenants).values({ id: tenantId, slug: tenantId, name: 'File linking' })
  for (const who of [mine, theirs]) {
    await db.insert(users).values({ id: who.user, email: `${who.user}@example.com`, name: 'U' })
    await db.insert(tenantUsers).values({
      id: who.member,
      tenantId,
      userId: who.user,
      status: 'active',
      displayName: 'U',
    })
    await db
      .insert(people)
      .values({ id: who.person, tenantId, userId: who.user, firstName: 'A', lastName: 'B' })
  }
  await db.insert(orgUnits).values({ id: siteId, tenantId, level: 'site', name: 'Site' })
  templateId = await template()
})
afterAll(async () => {
  try {
    // Deleting a file queues its stored object for removal, which needs the tenant's scope.
    await withTenant(app.db, tenantId, async (tx) => {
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

describe('a file of a record the caller cannot see', () => {
  /** Runs the save, then proves that the file is still refused. */
  async function refuses(
    ctx: () => RequestContext,
    link: (ctx: RequestContext, id: string) => Promise<unknown>,
  ) {
    const id = await restrictedPhoto()
    const caller = ctx()
    expect(await opens(caller, id)).toBe(false)
    const outcome = await link(caller, id).then(
      (value) => value,
      (error: unknown) => error,
    )
    expect(await opens(caller, id)).toBe(false)
    return outcome
  }

  it('is refused in an autosaved form draft', async () => {
    const result = await refuses(filler, (ctx, id) => draft(ctx).save({ site_photos: photos(id) }))
    expect(result).toEqual({ ok: false, error: NOT_FOUND, reason: 'invalid' })
  })

  it('is refused in a repeating section of a form draft', async () => {
    const result = await refuses(filler, (ctx, id) =>
      draft(ctx).save({}, { rows: [{ row_photos: photos(id) }] }),
    )
    expect(result).toMatchObject({ ok: false, reason: 'invalid' })
  })

  it('is refused in a field edit of a form record', async () => {
    const result = await refuses(filler, async (ctx, id) =>
      saveAppRecordEdits(ctx, await response(), [
        { fieldId: 'site_photos', base: undefined, value: photos(id) },
      ] as never),
    )
    expect(result).toEqual({ ok: false, error: NOT_FOUND, reason: 'invalid' })
  })

  it.each(['new response', 'existing draft'])(
    'is refused in a submitted form: %s',
    async (kind) => {
      const result = await refuses(filler, async (ctx, id) =>
        submitFormResponseLifecycle(ctx, {
          templateId,
          data: { site_photos: photos(id) },
          responseId: kind === 'existing draft' ? await response() : null,
        }),
      )
      expect(result).toEqual({
        ok: false,
        errors: [{ fieldId: 'site_photos', message: NOT_FOUND }],
      })
    },
  )

  it('is refused by the API, on create and on update', async () => {
    const api = () => ({ ...filler(), membership: null, personId: null })
    const created = await refuses(api, async (ctx, id) =>
      createBuilderAppResponse(ctx, apiApp(), { data: { site_photos: photos(id) } }),
    )
    expect(created).toMatchObject({ status: 400 })
    const updated = await refuses(api, async (ctx, id) =>
      updateBuilderAppResponse(ctx, apiApp(), await response(), {
        fields: { site_photos: photos(id) },
      }),
    )
    expect(updated).toMatchObject({ status: 400 })
  })

  it.each([
    ['upper case', (id: string) => id.toUpperCase()],
    ['no hyphens', (id: string) => id.replaceAll('-', '')],
  ])('is refused when its id is written in another way: %s', async (_name, spell) => {
    await refuses(filler, (ctx, id) => {
      const value = photos(id)
      value.attachments[0]!.attachmentId = spell(id)
      return draft(ctx).save({ site_photos: value })
    })
  })

  it('is refused as a journal photo', async () => {
    const result = await refuses(
      () => as(mine, 'journals.create', 'journals.update.own', 'journals.update'),
      async (_ctx, id) => attachJournalPhotos({ entryId: await journal(), attachmentIds: [id] }),
    )
    expect(result).toEqual({ ok: false, error: NOT_FOUND })
  })

  it('is refused as a corrective action photo', async () => {
    const result = await refuses(
      () => as(mine, 'ca.update', 'ca.read.all'),
      async (_ctx, id) => attachCaPhotos(await correctiveAction(), [id]),
    )
    expect(result).toEqual({ ok: false, error: NOT_FOUND })
  })

  it('is refused as a hazard assessment photo', async () => {
    await refuses(
      () => as(mine, 'hazid.update'),
      async (_ctx, id) => {
        const form = new FormData()
        form.set('assessmentId', await assessment(mine.member))
        form.set('attachmentIds', id)
        await attachPhotos(form)
      },
    )
  })

  it('is refused as a photo of an external form', async () => {
    const outcome = await refuses(
      () => as(mine, 'hazid.update', 'forms.response.create'),
      async (_ctx, id) => captureExternalAssessmentApp(await externalCapture([id])),
    )
    expect(outcome).toMatchObject({ message: NOT_FOUND })
  })

  it('is refused as an equipment photo', async () => {
    await refuses(
      () => as(mine, 'equipment.manage', 'equipment.read.all'),
      async (_ctx, id) => setEquipmentPhoto(await equipmentItem(), id),
    )
  })

  it('is refused as a file of the caller’s own profile', async () => {
    const result = await refuses(
      () => as(mine),
      (_ctx, id) =>
        addPersonFile({ personId: mine.person, attachmentId: id, label: 'x', kind: 'other' }),
    )
    expect(result).toEqual({ ok: false, error: NOT_FOUND })
  })

  it('is refused as a course file', async () => {
    await refuses(
      () => as(mine, 'training.course.manage'),
      async (_ctx, id) => addCourseFile(await course(), id, null),
    )
  })
})

async function correctiveAction() {
  return only(
    await db
      .insert(correctiveActions)
      .values({
        tenantId,
        reference: randomUUID(),
        title: 'Fix',
        severity: 'low',
        source: 'other',
        ownerTenantUserId: mine.member,
      })
      .returning(),
  ).id
}
async function equipmentItem() {
  return only(
    await db
      .insert(equipmentItems)
      .values({ tenantId, assetTag: randomUUID(), qrToken: randomUUID(), name: 'Lift' })
      .returning(),
  ).id
}
async function course() {
  return only(
    await db
      .insert(trainingCourses)
      .values({ tenantId, code: randomUUID(), name: 'Course', deliveryType: 'self_paced' })
      .returning(),
  ).id
}
/** The form of an external capture in an assessment of `mine`. */
async function externalCapture(photoIds: string[]) {
  const typeId = only(
    await db.insert(hazidAssessmentTypes).values({ tenantId, name: randomUUID() }).returning(),
  ).id
  const appTemplateId = await template({
    recordConfig: { externalCapture: { enabled: true } } as never,
  })
  const typeAppId = only(
    await db
      .insert(hazidAssessmentTypeApps)
      .values({ tenantId, typeId, templateId: appTemplateId, key: 'app', label: 'App' })
      .returning(),
  ).id
  const form = new FormData()
  form.set('assessmentId', await assessment(mine.member, { assessmentTypeId: typeId }))
  form.set('typeAppId', typeAppId)
  form.set('issuer', 'Client')
  form.set('photoIds', photoIds.join(','))
  return form
}

describe('files that may be linked', () => {
  it('follows a new upload through autosaves and the submission', async () => {
    const ctx = filler()
    const [first, second] = [await upload(), await upload()]
    const { responseId, save } = draft(ctx)
    expect(await save({ site_photos: photos(first) })).toMatchObject({ ok: true })
    expect(
      await save({ site_photos: photos(first) }, { rows: [{ row_photos: photos(second) }] }),
    ).toMatchObject({ ok: true })
    // Removed, saved, then put back.
    expect(await save({}, { rows: [{ row_photos: photos(second) }] })).toMatchObject({ ok: true })
    expect(await save({ site_photos: photos(first) })).toMatchObject({ ok: true })
    expect(
      await submitFormResponseLifecycle(ctx, {
        templateId,
        responseId,
        data: { site_photos: photos(first), rows: [{ row_photos: photos(second) }] },
      }),
    ).toMatchObject({ ok: true, responseId })
    expect(await opens(as(theirs), first)).toBe(false)
  })

  it('does not check a stored file again when someone who cannot open it saves and submits', async () => {
    const stored = await restrictedPhoto()
    const responseId = await response({ submittedBy: null, data: { site_photos: photos(stored) } })
    const ctx = filler()
    expect(await opens(ctx, stored)).toBe(false)
    const { save } = draft(ctx, responseId, false)
    expect(await save({ note: 'a', site_photos: photos(stored) })).toMatchObject({ ok: true })
    expect(await save({ note: 'b', site_photos: photos(stored) })).toMatchObject({ ok: true })
    expect(
      await submitFormResponseLifecycle(ctx, {
        templateId,
        responseId,
        data: { note: 'c', site_photos: photos(stored) },
      }),
    ).toMatchObject({ ok: true })
  })

  it('lets a reviewer add a photo beside a stored one', async () => {
    const stored = await restrictedPhoto()
    const responseId = await response({
      submittedBy: theirs.member,
      status: 'submitted',
      data: { site_photos: photos(stored) },
    })
    const base = photos(stored)
    expect(
      await saveAppRecordEdits(
        as(mine, 'forms.response.read.all', 'forms.response.update'),
        responseId,
        [{ fieldId: 'site_photos', base, value: photos(stored, await upload()) }] as never,
      ),
    ).toMatchObject({ ok: true, conflicts: [] })
  })

  it('accepts new and stored files from the API', async () => {
    const ctx: RequestContext = {
      ...filler(),
      membership: null,
      personId: null,
      scopes: [{ type: 'tenant' }],
    }
    const id = await upload()
    const created = await createBuilderAppResponse(ctx, apiApp(), {
      data: { site_photos: photos(id) },
    })
    await updateBuilderAppResponse(ctx, apiApp(), created.id, {
      data: { note: 'x', site_photos: photos(id, await upload()) },
    })
  })

  it('adds an inspection photo the caller can see to a corrective action', async () => {
    const id = await upload()
    const typeId = only(
      await db.insert(inspectionTypes).values({ tenantId, name: randomUUID() }).returning(),
    ).id
    const recordId = only(
      await db
        .insert(inspectionRecords)
        .values({
          tenantId,
          typeId,
          reference: randomUUID(),
          occurredAt: when,
          inspectorTenantUserId: mine.member,
        })
        .returning(),
    ).id
    await db.insert(inspectionRecordAttachments).values({ tenantId, recordId, attachmentId: id })
    const caId = await correctiveAction()
    as(mine, 'ca.update', 'ca.read.self')
    expect(await attachCaPhotos(caId, [id])).toEqual({ ok: true })
    // A repeated request changes nothing.
    expect(await attachCaPhotos(caId, [id])).toEqual({ ok: true })
    expect(await db.select().from(caPhotos).where(eq(caPhotos.caId, caId))).toHaveLength(1)
  })

  it('fills in an app of a hazard assessment, with a photo of the assessment', async () => {
    const assessmentId = await assessment(theirs.member)
    const shared = await upload()
    await db.insert(hazidAssessmentPhotos).values({ tenantId, assessmentId, attachmentId: shared })
    const responseId = await response({
      submittedBy: null,
      siteOrgUnitId: siteId,
      sourceEntityType: 'hazid_assessment',
      sourceEntityId: assessmentId,
    })
    await db
      .insert(hazidAssessmentAppResponses)
      .values({ tenantId, assessmentId, templateId, responseId })
    const own = await upload()
    expect(
      await draft(filler(), responseId, false).save({ site_photos: photos(own, shared) }),
    ).toMatchObject({ ok: false })
    const ctx = as(mine, 'forms.response.create', 'hazid.read.all')
    expect(
      await draft(ctx, responseId, false).save({ site_photos: photos(own, shared) }),
    ).toMatchObject({ ok: true })
    expect(
      await submitFormResponseLifecycle(ctx, {
        templateId,
        responseId,
        data: { site_photos: photos(own, shared) },
      }),
    ).toMatchObject({ ok: true })
  })

  it('captures an external form with new photos', async () => {
    const form = await externalCapture([await upload(), await upload()])
    as(mine, 'hazid.update', 'forms.response.create')
    // The action opens the saved form.
    await expect(captureExternalAssessmentApp(form)).rejects.toThrow('NEXT_REDIRECT')
  })

  it('attaches new uploads to a journal, a profile and a course', async () => {
    as(mine, 'journals.create', 'journals.update.own', 'journals.update')
    const entryId = await journal()
    const id = await upload()
    expect(await attachJournalPhotos({ entryId, attachmentIds: [id] })).toMatchObject({ ok: true })
    expect(
      await db.select().from(journalEntryPhotos).where(eq(journalEntryPhotos.entryId, entryId)),
    ).toHaveLength(1)
    const file = await upload('document')
    expect(
      await addPersonFile({ personId: mine.person, attachmentId: file, label: 'x', kind: 'other' }),
    ).toEqual({ ok: true })
    expect(
      await db.select().from(personFiles).where(eq(personFiles.attachmentId, file)),
    ).toHaveLength(1)
    as(mine, 'training.course.manage')
    const courseId = await course()
    const material = await upload('document')
    expect(await addCourseFile(courseId, material, null)).toEqual({ ok: true })
    expect(
      await db
        .select()
        .from(trainingCourseFiles)
        .where(eq(trainingCourseFiles.attachmentId, material)),
    ).toHaveLength(1)
  })

  it('refuses a missing file with the same words as a hidden one', async () => {
    expect(await draft(filler()).save({ site_photos: photos(randomUUID()) })).toEqual({
      ok: false,
      error: NOT_FOUND,
      reason: 'invalid',
    })
  })
})

describe('photo analysis', () => {
  const analyst = () => as(mine, 'forms.response.create', 'forms.ai.generate')

  it('leaves out photos the caller cannot open', async () => {
    const hidden = await restrictedPhoto()
    await db.update(attachments).set({ uploadedBy: theirs.user }).where(eq(attachments.id, hidden))
    const own = await upload()
    analyst()
    analyzed.mockReset().mockResolvedValue({})
    await analyzePhotos({ attachmentIds: [hidden.toUpperCase(), own, 'not-an-id'] })
    expect(analyzed.mock.calls.map((call) => call[1])).toEqual([[own]])
  })

  it('accepts the caller’s own upload once it is saved in a draft', async () => {
    const own = await upload()
    const ctx = analyst()
    expect(await draft(ctx).save({ site_photos: photos(own) })).toMatchObject({ ok: true })
    analyzed.mockReset().mockResolvedValue({})
    expect(await analyzePhotos({ attachmentIds: [own] })).toMatchObject({ ok: true })
    expect(analyzed.mock.calls.map((call) => call[1])).toEqual([[own]])
  })
})
