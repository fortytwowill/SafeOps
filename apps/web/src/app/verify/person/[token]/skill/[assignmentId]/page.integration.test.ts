import { randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { createClient, withTenant } from '@beaconhs/db'
import {
  attachments,
  people,
  storageObjectDeletionOutbox,
  tenants,
  trainingSkillAssignmentFiles,
  trainingSkillAssignments,
  trainingSkillAuthorities,
  trainingSkillTypes,
} from '@beaconhs/db/schema'

vi.mock('server-only', () => ({}))
vi.mock('next/navigation', () => ({
  notFound: vi.fn(),
  redirect: (url: string) => {
    throw new Error(`redirect ${url}`)
  },
}))
vi.mock('@beaconhs/storage', () => ({
  presignGet: async ({ key }: { key: string }) => key,
  resolveTenantLogoUrl: async () => null,
}))
vi.mock('../../_card-page', () => ({
  factDay: vi.fn(),
  PublicCardNotFound: () => null,
  PublicCardPage: () => null,
  verifyQrDataUrl: vi.fn(),
}))
import VerifyPersonSkillPage from './page'

for (const url of [process.env.DATABASE_URL, process.env.SUPERADMIN_DATABASE_URL]) {
  if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname))
    throw new Error('Public skill file tests require an isolated localhost database')
}
const app = createClient({ url: process.env.DATABASE_URL })
const admin = createClient({ url: process.env.SUPERADMIN_DATABASE_URL })
const tenantId = randomUUID()
const assignmentId = randomUUID()
const skillTypeId = randomUUID()
const token = randomUUID()

async function addFile(kind: string) {
  const [file] = await admin.db
    .insert(attachments)
    .values({
      tenantId,
      kind: 'document',
      r2Key: `t/${tenantId}/${kind}-${randomUUID()}`,
      contentType: 'application/pdf',
      sizeBytes: 1,
      filename: 'f.pdf',
    })
    .returning()
  await admin.db
    .insert(trainingSkillAssignmentFiles)
    .values({
      tenantId,
      skillAssignmentId: assignmentId,
      attachmentId: file!.id,
      label: kind,
      kind,
    })
  return file!
}
const setSkill = (evidenceAttachmentId: string | null) =>
  admin.db
    .update(trainingSkillAssignments)
    .set({ evidenceAttachmentId })
    .where(eq(trainingSkillAssignments.id, assignmentId))
/** The file the public page sends the visitor to, or null. */
async function shown() {
  try {
    await VerifyPersonSkillPage({ params: Promise.resolve({ token, assignmentId }) })
    return null
  } catch (error) {
    return (error as Error).message.replace('redirect ', '')
  }
}
const clearFiles = () =>
  withTenant(app.db, tenantId, async (tx) => {
    await tx.delete(trainingSkillAssignmentFiles)
    await tx.delete(attachments)
    await tx.delete(storageObjectDeletionOutbox)
  })

beforeAll(async () => {
  const [personId, authorityId] = [randomUUID(), randomUUID()]
  await admin.db.insert(tenants).values({ id: tenantId, slug: tenantId, name: 'Badges' })
  await admin.db
    .insert(people)
    .values({ id: personId, tenantId, firstName: 'A', lastName: 'B', badgeToken: token })
  await admin.db.insert(trainingSkillAuthorities).values({ id: authorityId, tenantId, name: 'A' })
  await admin.db
    .insert(trainingSkillTypes)
    .values({ id: skillTypeId, tenantId, authorityId, name: 'Rigging', viewSource: 'evidence' })
  await admin.db.insert(trainingSkillAssignments).values({
    id: assignmentId,
    tenantId,
    personId,
    skillTypeId,
    grantedOn: '2026-01-01',
    status: 'complete',
  })
})
beforeEach(async () => {
  await setSkill(null)
  await clearFiles()
  await admin.db
    .update(trainingSkillTypes)
    .set({ viewSource: 'evidence' })
    .where(eq(trainingSkillTypes.id, skillTypeId))
})
afterAll(async () => {
  await setSkill(null)
  await clearFiles()
  await admin.db.delete(tenants).where(eq(tenants.id, tenantId))
  await Promise.all([app.sql.end(), admin.sql.end()])
})

it('shows the certificate, not a newer supporting file', async () => {
  const certificate = await addFile('certificate')
  for (const kind of ['evidence', 'photo', 'other']) await addFile(kind)
  expect(await shown()).toBe(certificate.r2Key)
})

it('shows no supporting file unless staff chose it as the credential', async () => {
  const evidence = await addFile('evidence')
  expect(await shown()).toBeNull()
  await setSkill(evidence.id)
  expect(await shown()).toBe(evidence.r2Key)
})

it('shows no uploaded file for a skill with a generated card', async () => {
  await addFile('certificate')
  await admin.db
    .update(trainingSkillTypes)
    .set({ viewSource: 'generated', credentialOutputIds: [] })
    .where(eq(trainingSkillTypes.id, skillTypeId))
  expect(await shown()).toBeNull()
})
