import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import type { RequestContext } from '@beaconhs/tenant'
const auth = vi.hoisted(() => ({ context: null as RequestContext | null }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/auth', () => ({ getRequestContext: async () => auth.context }))
vi.mock('@beaconhs/storage', async (original) => ({
  ...(await original<typeof import('@beaconhs/storage')>()),
  presignGet: async () => 'https://storage.example/signed',
}))
import { eq } from 'drizzle-orm'
import { createClient, withTenant, type Database } from '@beaconhs/db'
import {
  attachments,
  caCompleteSteps,
  caPhotos,
  correctiveActions,
  equipmentInspectionRecordAttachments,
  equipmentInspectionRecordCriteria,
  equipmentInspectionRecords,
  hazidAssessmentPhotos,
  hazidAssessments,
  hazidAssessmentSignatures,
  incidentAttachments,
  incidents,
  inspectionRecordAttachments,
  inspectionRecordCriteria,
  inspectionRecords,
  inspectionTypes,
  journalEntries,
  journalEntryPhotos,
  orgUnits,
  people,
  personFiles,
  ppeAnnualRecords,
  ppeInspectionAttachments,
  ppeInspections,
  ppeItems,
  ppeTypes,
  storageObjectDeletionOutbox,
  tenants,
  tenantUsers,
  trainingRecordFiles,
  trainingRecords,
  trainingSkillAssignmentFiles,
  trainingSkillAssignments,
  users,
} from '@beaconhs/db/schema'
import { attachmentUrl } from '@/lib/attachment-url'
import { GET } from './route'

const url = process.env.DATABASE_URL,
  adminUrl = process.env.SUPERADMIN_DATABASE_URL
for (const value of [url, adminUrl]) {
  if (!value || !['localhost', '127.0.0.1'].includes(new URL(value).hostname))
    throw new Error('Attachment access tests require an isolated localhost database')
}
const app = createClient({ url, max: 4 }),
  admin = createClient({ url: adminUrl, max: 2 })
const tenantId = randomUUID(),
  siteId = randomUUID()
const mine = { user: randomUUID(), member: randomUUID(), person: randomUUID() }
const theirs = { user: randomUUID(), member: randomUUID(), person: randomUUID() }

type Actor = { user: string; member: string; person: string }
function signIn(
  who: Actor,
  permissions: string[] = [],
  scopes: RequestContext['scopes'] = [],
): void {
  auth.context = {
    tenantId,
    userId: who.user,
    membership: { id: who.member, displayName: 'Member' },
    personId: who.person,
    isSuperAdmin: false,
    permissions: new Set(permissions),
    scopes,
    timezone: 'America/Toronto',
    locale: 'en',
    defaultLocale: 'en',
    enabledLocales: ['en'],
    localeOverride: null,
    db: (run) => withTenant(app.db, tenantId, run),
  }
}
async function open(id: string): Promise<number> {
  const response = await GET(new NextRequest(`http://localhost${attachmentUrl(id)}`), {
    params: Promise.resolve({ id }),
  })
  return response.status
}
async function upload(tx: Database, kind: 'image' | 'document' | 'signature' = 'image') {
  const id = randomUUID()
  await tx.insert(attachments).values({
    id,
    tenantId,
    kind,
    r2Key: `t/${tenantId}/${id}`,
    contentType: kind === 'document' ? 'application/pdf' : 'image/png',
    sizeBytes: 1,
    filename: 'file',
  })
  return id
}
const only = <T>(rows: T[]): T => rows[0]!
const occurredAt = new Date('2026-01-05T12:00:00Z')

/** One file per owner kind, attached to a record that belongs to `theirs` at `siteId`. */
const OWNERS: Record<string, { seesAll: string; site?: string; attach: () => Promise<string> }> = {
  'incident photo': {
    seesAll: 'incidents.read.all',
    site: 'incidents.read.site',
    attach: async () => {
      const id = await upload(admin.db)
      const record = only(
        await admin.db
          .insert(incidents)
          .values({
            tenantId,
            reference: randomUUID(),
            title: 'Fall',
            type: 'injury',
            severity: 'no_injury',
            occurredAt,
            siteOrgUnitId: siteId,
            reportedByTenantUserId: theirs.member,
          })
          .returning(),
      )
      await admin.db
        .insert(incidentAttachments)
        .values({ tenantId, incidentId: record.id, attachmentId: id })
      return id
    },
  },
  'corrective action photo': {
    seesAll: 'ca.read.all',
    site: 'ca.read.site',
    attach: async () => {
      const id = await upload(admin.db)
      const record = await correctiveAction()
      await admin.db.insert(caPhotos).values({ tenantId, caId: record.id, attachmentId: id })
      return id
    },
  },
  'corrective action signature': {
    seesAll: 'ca.read.all',
    attach: async () => {
      const id = await upload(admin.db, 'signature')
      const record = await correctiveAction()
      await admin.db
        .insert(caCompleteSteps)
        .values({ tenantId, caId: record.id, kind: 'signature', signatureAttachmentId: id })
      return id
    },
  },
  'inspection photo': {
    seesAll: 'inspections.read.all',
    site: 'inspections.read.site',
    attach: async () => {
      const id = await upload(admin.db)
      const record = await inspection()
      await admin.db
        .insert(inspectionRecordAttachments)
        .values({ tenantId, recordId: record.id, attachmentId: id })
      return id
    },
  },
  'inspection answer photo': {
    seesAll: 'inspections.read.all',
    attach: async () => {
      const id = await upload(admin.db)
      const record = await inspection()
      await admin.db.insert(inspectionRecordCriteria).values({
        tenantId,
        recordId: record.id,
        questionTextSnapshot: 'Guard rails?',
        sequence: 0,
        photoAttachmentIds: [randomUUID(), id],
      } as typeof inspectionRecordCriteria.$inferInsert)
      return id
    },
  },
  'inspection customer signature': {
    seesAll: 'inspections.read.all',
    attach: async () => {
      const id = await upload(admin.db, 'signature')
      await inspection({ customerSignatureAttachmentId: id })
      return id
    },
  },
  'hazard assessment photo': {
    seesAll: 'hazid.read.all',
    site: 'hazid.read.site',
    attach: async () => {
      const id = await upload(admin.db)
      const record = await assessment()
      await admin.db
        .insert(hazidAssessmentPhotos)
        .values({ tenantId, assessmentId: record.id, attachmentId: id })
      return id
    },
  },
  'hazard assessment signature': {
    seesAll: 'hazid.read.all',
    attach: async () => {
      const id = await upload(admin.db, 'signature')
      const record = await assessment()
      await admin.db.insert(hazidAssessmentSignatures).values({
        tenantId,
        assessmentId: record.id,
        signerName: 'Signer',
        signatureType: 'external',
        externalName: 'Signer',
        signatureAttachmentId: id,
        signedAt: occurredAt,
      } as typeof hazidAssessmentSignatures.$inferInsert)
      return id
    },
  },
  'equipment inspection file': {
    seesAll: 'equipment.read.all',
    site: 'equipment.read.site',
    attach: async () => {
      const id = await upload(admin.db, 'document')
      const record = await equipmentInspection()
      await admin.db
        .insert(equipmentInspectionRecordAttachments)
        .values({ tenantId, recordId: record.id, attachmentId: id })
      return id
    },
  },
  'equipment inspection answer photo': {
    seesAll: 'equipment.read.all',
    attach: async () => {
      const id = await upload(admin.db)
      const record = await equipmentInspection()
      await admin.db.insert(equipmentInspectionRecordCriteria).values({
        tenantId,
        recordId: record.id,
        questionTextSnapshot: 'Brakes?',
        sequence: 0,
        photoAttachmentIds: [id],
      } as typeof equipmentInspectionRecordCriteria.$inferInsert)
      return id
    },
  },
  'journal photo': {
    seesAll: 'journals.read.all',
    site: 'journals.read.site',
    attach: async () => {
      const id = await upload(admin.db)
      const record = only(
        await admin.db
          .insert(journalEntries)
          .values({
            tenantId,
            reference: randomUUID(),
            entryDate: '2026-01-05',
            personId: theirs.person,
            createdByTenantUserId: theirs.member,
            siteOrgUnitId: siteId,
          })
          .returning(),
      )
      await admin.db
        .insert(journalEntryPhotos)
        .values({ tenantId, entryId: record.id, attachmentId: id })
      return id
    },
  },
  'PPE inspection photo': {
    seesAll: 'ppe.inspect',
    attach: async () => {
      const id = await upload(admin.db)
      const item = await ppeItem()
      const record = only(
        await admin.db
          .insert(ppeInspections)
          .values({
            tenantId,
            typeId: item.typeId,
            itemId: item.id,
            kind: 'pre_use',
            result: 'pass',
            inspectedOn: '2026-01-05',
          })
          .returning(),
      )
      await admin.db
        .insert(ppeInspectionAttachments)
        .values({ tenantId, inspectionId: record.id, attachmentId: id })
      return id
    },
  },
  'PPE certificate': {
    seesAll: 'ppe.read.all',
    attach: async () => {
      const id = await upload(admin.db, 'document')
      const item = await ppeItem()
      await admin.db.insert(ppeAnnualRecords).values({
        tenantId,
        itemId: item.id,
        year: '2026',
        inspectedOn: '2026-01-05',
        certificateAttachmentId: id,
        result: 'pass',
      } as typeof ppeAnnualRecords.$inferInsert)
      return id
    },
  },
  'training certificate': {
    seesAll: 'training.read.all',
    attach: async () => {
      const id = await upload(admin.db, 'document')
      await trainingRecord({ certificateAttachmentId: id })
      return id
    },
  },
  'training record file': {
    seesAll: 'training.record.create',
    attach: async () => {
      const id = await upload(admin.db, 'document')
      const record = await trainingRecord()
      await admin.db
        .insert(trainingRecordFiles)
        .values({ tenantId, recordId: record.id, attachmentId: id, label: 'File', kind: 'other' })
      return id
    },
  },
  'skill evidence': {
    seesAll: 'training.read.all',
    attach: async () => {
      const id = await upload(admin.db, 'document')
      await skill({ evidenceAttachmentId: id })
      return id
    },
  },
  'skill file': {
    seesAll: 'training.course.manage',
    attach: async () => {
      const id = await upload(admin.db, 'document')
      const record = await skill()
      await admin.db.insert(trainingSkillAssignmentFiles).values({
        tenantId,
        skillAssignmentId: record.id,
        attachmentId: id,
        label: 'File',
        kind: 'evidence',
      })
      return id
    },
  },
  'person file': {
    seesAll: 'admin.org.manage',
    attach: async () => {
      const id = await upload(admin.db, 'document')
      await admin.db.insert(personFiles).values({
        tenantId,
        personId: theirs.person,
        attachmentId: id,
        label: 'Resume',
        kind: 'resume',
      })
      return id
    },
  },
}

async function correctiveAction() {
  return only(
    await admin.db
      .insert(correctiveActions)
      .values({
        tenantId,
        reference: randomUUID(),
        title: 'Fix',
        siteOrgUnitId: siteId,
        ownerTenantUserId: theirs.member,
      } as typeof correctiveActions.$inferInsert)
      .returning(),
  )
}
async function inspection(extra: Partial<typeof inspectionRecords.$inferInsert> = {}) {
  const type = only(
    await admin.db
      .insert(inspectionTypes)
      .values({ tenantId, name: randomUUID() } as typeof inspectionTypes.$inferInsert)
      .returning(),
  )
  return only(
    await admin.db
      .insert(inspectionRecords)
      .values({
        tenantId,
        reference: randomUUID(),
        typeId: type.id,
        occurredAt,
        siteOrgUnitId: siteId,
        inspectorTenantUserId: theirs.member,
        ...extra,
      })
      .returning(),
  )
}
async function assessment() {
  return only(
    await admin.db
      .insert(hazidAssessments)
      .values({
        tenantId,
        reference: randomUUID(),
        occurredAt,
        siteOrgUnitId: siteId,
        reportedByTenantUserId: theirs.member,
      })
      .returning(),
  )
}
async function equipmentInspection() {
  return only(
    await admin.db
      .insert(equipmentInspectionRecords)
      .values({
        tenantId,
        reference: randomUUID(),
        occurredAt,
        isRental: true,
        equipmentNameSnapshot: 'Rented lift',
        siteOrgUnitId: siteId,
        inspectorTenantUserId: theirs.member,
      } as typeof equipmentInspectionRecords.$inferInsert)
      .returning(),
  )
}
async function ppeItem() {
  const type = only(
    await admin.db
      .insert(ppeTypes)
      .values({ tenantId, name: randomUUID(), category: 'fall_protection' })
      .returning(),
  )
  return only(
    await admin.db
      .insert(ppeItems)
      .values({
        tenantId,
        typeId: type.id,
        status: 'issued',
        currentHolderPersonId: theirs.person,
      })
      .returning(),
  )
}
async function trainingRecord(extra: Partial<typeof trainingRecords.$inferInsert> = {}) {
  return only(
    await admin.db
      .insert(trainingRecords)
      .values({
        tenantId,
        personId: theirs.person,
        source: 'external_upload',
        completedOn: '2026-01-05',
        ...extra,
      } as typeof trainingRecords.$inferInsert)
      .returning(),
  )
}
async function skill(extra: Partial<typeof trainingSkillAssignments.$inferInsert> = {}) {
  return only(
    await admin.db
      .insert(trainingSkillAssignments)
      .values({
        tenantId,
        personId: theirs.person,
        grantedOn: '2026-01-05',
        ...extra,
      } as typeof trainingSkillAssignments.$inferInsert)
      .returning(),
  )
}

beforeAll(async () => {
  await admin.db.insert(tenants).values({ id: tenantId, slug: tenantId, name: 'Files' })
  await admin.db
    .insert(orgUnits)
    .values({ id: siteId, tenantId, level: 'site', name: 'Site' } as typeof orgUnits.$inferInsert)
  for (const who of [mine, theirs]) {
    await admin.db
      .insert(users)
      .values({ id: who.user, name: 'Person', email: `${who.user}@example.test` })
    await admin.db
      .insert(tenantUsers)
      .values({ id: who.member, tenantId, userId: who.user, status: 'active' })
    await admin.db
      .insert(people)
      .values({ id: who.person, tenantId, firstName: 'A', lastName: 'B', userId: who.user })
  }
})
afterAll(async () => {
  try {
    // Deleting a file queues its stored object for removal, which needs the tenant's scope.
    await withTenant(app.db, tenantId, async (tx) => {
      await tx.delete(attachments)
      await tx.delete(storageObjectDeletionOutbox)
    })
    await admin.db.delete(tenants).where(eq(tenants.id, tenantId))
    for (const who of [mine, theirs]) await admin.db.delete(users).where(eq(users.id, who.user))
  } finally {
    await app.sql.end()
    await admin.sql.end()
  }
})

describe('files follow the record that owns them', () => {
  it.each(Object.entries(OWNERS))('%s', async (_name, { seesAll, site, attach }) => {
    const id = await attach()
    signIn(mine)
    expect(await open(id)).toBe(404)
    signIn(theirs)
    expect(await open(id)).toBe(307)
    signIn(mine, [seesAll])
    expect(await open(id)).toBe(307)
    if (site) {
      signIn(mine, [site], [{ type: 'sites', siteIds: [siteId] }])
      expect(await open(id)).toBe(307)
      signIn(mine, [site], [{ type: 'sites', siteIds: [randomUUID()] }])
      expect(await open(id)).toBe(404)
    }
  })

  it('opens a file when any one of its records is visible', async () => {
    const id = await OWNERS['incident photo']!.attach()
    const record = await correctiveAction()
    await admin.db.insert(caPhotos).values({ tenantId, caId: record.id, attachmentId: id })
    signIn(mine, ['ca.read.all'])
    expect(await open(id)).toBe(307)
  })

  it('keeps files without an owning record open to signed-in members of the tenant', async () => {
    const id = await upload(admin.db)
    signIn(mine)
    expect(await open(id)).toBe(307)
  })

  it('never opens a file of another tenant', async () => {
    const id = await upload(admin.db)
    signIn(mine, ['*'])
    auth.context!.db = (run) => withTenant(app.db, randomUUID(), run)
    expect(await open(id)).toBe(404)
  })
})
