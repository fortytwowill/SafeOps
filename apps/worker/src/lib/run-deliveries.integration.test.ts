import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import type { Job } from 'bullmq'
import type { Database } from '@beaconhs/db'

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0]
const state = vi.hoisted(() => ({
  pools: [] as Array<{ end: () => Promise<void> }>,
  mailed: [] as string[],
}))
vi.mock('@beaconhs/db', async (load) => {
  const actual = await load<typeof import('@beaconhs/db')>()
  for (const value of [process.env.DATABASE_URL, process.env.SUPERADMIN_DATABASE_URL])
    if (!value || !['localhost', '127.0.0.1', '::1', '[::1]'].includes(new URL(value).hostname))
      throw new Error('This test requires an isolated localhost database')
  const app = actual.createClient({ url: process.env.DATABASE_URL!, max: 2 })
  const admin = actual.createClient({ url: process.env.SUPERADMIN_DATABASE_URL!, max: 2 })
  state.pools.push(app.sql, admin.sql)
  return {
    ...actual,
    db: app.db,
    withSuperAdmin: async <T>(_db: Database, run: (tx: Transaction) => Promise<T>) =>
      admin.db.transaction((tx) => run(tx)),
  }
})
vi.mock('@beaconhs/jobs', async (load) => ({
  ...(await load<typeof import('@beaconhs/jobs')>()),
  enqueueEmail: async (data: { to: string }) => void state.mailed.push(data.to),
  enqueueNotification: async () => undefined,
}))
vi.mock('@beaconhs/storage', async (load) => ({
  ...(await load<typeof import('@beaconhs/storage')>()),
  putObject: async () => undefined,
  deleteObject: async () => undefined,
  getObject: async () => Buffer.from('pdf'),
  headObject: async () => ({ contentType: 'application/pdf', contentLength: 3 }),
  presignGet: async () => 'https://files.example.test/report.pdf',
}))
vi.mock('@beaconhs/forms-pdf', async (load) => ({
  ...(await load<typeof import('@beaconhs/forms-pdf')>()),
  renderHtmlDocumentPdf: async () => Buffer.from('pdf'),
}))
vi.mock('@beaconhs/briefs', async (load) => ({
  ...(await load<typeof import('@beaconhs/briefs')>()),
  generateBrief: async () => ({
    skipped: false,
    result: { headline: 'H', summary: 'S', sections: [], changes: [], followUps: [] },
    evidence: { scope: {}, window: { label: 'Day' }, facts: [], sources: [], records: [] },
    aiMeta: { model: null },
  }),
}))

import { and, eq } from 'drizzle-orm'
import { db, withSuperAdmin, withTenant } from '@beaconhs/db'
import {
  attachments,
  briefRunDeliveries,
  briefRuns,
  briefs,
  reportDefinitions,
  reportRunDeliveries,
  reportRuns,
  reportSchedules,
  storageObjectDeletionOutbox,
  tenants,
  tenantUsers,
  users,
} from '@beaconhs/db/schema'
import { newAttachmentKey } from '@beaconhs/storage'
import { processAiJob } from '../workers/ai'
import { processReportRun } from '../workers/reports'

const tenantId = randomUUID(),
  ownerId = randomUUID(),
  ownerMember = randomUUID(),
  removedId = randomUUID(),
  briefId = randomUUID(),
  scheduleId = randomUUID(),
  attachmentId = randomUUID()
const kept = 'kept@example.test',
  removed = `${removedId}@example.test`
const at = new Date('2026-12-02T14:00:00Z')

const spec = {
  version: 1 as const,
  sources: [],
  instructions: '',
  sections: [],
  targetWords: 100,
  tier: 'fast' as const,
  emptyPolicy: 'send_notice' as const,
  compareWithPrevious: false,
}

beforeAll(async () => {
  await withSuperAdmin(db, async (tx) => {
    await tx.insert(tenants).values({ id: tenantId, slug: tenantId, name: 'Runs' })
    await tx.insert(users).values([
      { id: ownerId, name: 'Owner', email: `${ownerId}@example.test`, isSuperAdmin: true },
      { id: removedId, name: 'Removed', email: removed },
    ])
    // The second member was suspended after the first attempt.
    await tx.insert(tenantUsers).values([
      { id: ownerMember, tenantId, userId: ownerId },
      { tenantId, userId: removedId, status: 'suspended' },
    ])
    await tx.insert(briefs).values({ id: briefId, tenantId, name: 'Brief', spec })
    await tx.insert(attachments).values({
      id: attachmentId,
      tenantId,
      kind: 'document',
      r2Key: newAttachmentKey({ tenantId, kind: 'document', filename: 'report.pdf' }),
      contentType: 'application/pdf',
      sizeBytes: 3,
      filename: 'report.pdf',
    })
    const [definition] = await tx
      .insert(reportDefinitions)
      .values({
        tenantId,
        slug: 'r',
        name: 'R',
        category: 'custom',
        query: {},
        layout: {},
      } as never)
      .returning({ id: reportDefinitions.id })
    await tx.insert(reportSchedules).values({
      id: scheduleId,
      tenantId,
      definitionId: definition!.id,
      name: 'Weekly',
      cadence: 'weekly',
      hour: 8,
      minute: 0,
      runAsTenantUserId: ownerMember,
    } as never)
  })
})
beforeEach(() => void (state.mailed.length = 0))
afterAll(async () => {
  await withSuperAdmin(db, async (tx) => {
    await tx.delete(reportSchedules).where(eq(reportSchedules.tenantId, tenantId))
    await tx.delete(briefs).where(eq(briefs.tenantId, tenantId))
  })
  await withTenant(db, tenantId, (tx) =>
    tx.delete(attachments).where(eq(attachments.tenantId, tenantId)),
  )
  await withSuperAdmin(db, async (tx) => {
    await tx
      .delete(storageObjectDeletionOutbox)
      .where(eq(storageObjectDeletionOutbox.tenantId, tenantId))
    await tx.delete(tenants).where(eq(tenants.id, tenantId))
    for (const id of [ownerId, removedId]) await tx.delete(users).where(eq(users.id, id))
  })
  await Promise.all(state.pools.map((pool) => pool.end()))
})

const job = (data: object) =>
  ({ data, attemptsMade: 1, opts: { attempts: 3 } }) as never as Job<never>

async function reportRun(emails: string[], rows: { recipientEmail: string; status?: 'sent' }[]) {
  const runId = randomUUID()
  await withSuperAdmin(db, async (tx) => {
    await tx.insert(reportRuns).values({
      id: runId,
      tenantId,
      scheduleId,
      scheduledFor: new Date(at.getTime() + Math.floor(Math.random() * 1e9)),
      trigger: 'manual',
      status: 'running',
      pdfAttachmentId: attachmentId,
      rowCount: 1,
      requestSnapshot: {
        scheduleName: 'Weekly',
        definition: { name: 'R', slug: 'r' } as never,
        filters: {},
        recipientUserIds: [removedId],
        recipientEmails: emails,
        emailSubject: null,
        emailMessage: null,
        runAsTenantUserId: ownerMember,
        runAsRoleId: null,
      },
    })
    await tx.insert(reportRunDeliveries).values(rows.map((row) => ({ tenantId, runId, ...row })))
  })
  await processReportRun(job({ tenantId, scheduleId, runId }))
  return withSuperAdmin(db, async (tx) => ({
    run: (await tx.select().from(reportRuns).where(eq(reportRuns.id, runId)))[0]!.status,
    rows: (
      await tx.select().from(reportRunDeliveries).where(eq(reportRunDeliveries.runId, runId))
    ).map((row) => row.recipientEmail),
  }))
}

it('does not send a retried report to a member removed since the first attempt', async () => {
  const after = await reportRun([kept], [{ recipientEmail: kept }, { recipientEmail: removed }])
  expect(state.mailed).toEqual([kept])
  expect(after).toEqual({ run: 'running', rows: [kept] })
})

it('finishes a retried report that has nothing left to send', async () => {
  const after = await reportRun(
    [kept],
    [{ recipientEmail: kept, status: 'sent' }, { recipientEmail: removed }],
  )
  expect(state.mailed).toEqual([])
  expect(after).toEqual({ run: 'succeeded', rows: [kept] })
})

it('does not send a retried brief to a member removed since the first attempt', async () => {
  const runId = randomUUID()
  await withSuperAdmin(db, async (tx) => {
    await tx.insert(briefRuns).values({
      id: runId,
      tenantId,
      briefId,
      trigger: 'manual',
      status: 'running',
      briefName: 'Brief',
      specVersion: 1,
      specSnapshot: spec,
      windowStart: at,
      windowEnd: new Date(at.getTime() + 86_400_000),
      windowLabel: 'Day',
      timezone: 'UTC',
      runAsTenantUserId: ownerMember,
      delivery: { userIds: [removedId], groupIds: [], emails: [kept], subject: null },
    })
    await tx
      .insert(briefRunDeliveries)
      .values([kept, removed].map((recipientEmail) => ({ tenantId, runId, recipientEmail })))
  })
  await processAiJob(job({ kind: 'brief_run', tenantId, runId }))
  expect(state.mailed).toEqual([kept])
  const left = await withSuperAdmin(db, (tx) =>
    tx
      .select()
      .from(briefRunDeliveries)
      .where(
        and(eq(briefRunDeliveries.runId, runId), eq(briefRunDeliveries.recipientEmail, removed)),
      ),
  )
  expect(left).toEqual([])
})
