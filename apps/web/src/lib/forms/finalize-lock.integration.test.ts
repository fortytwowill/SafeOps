import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import type { RequestContext } from '@beaconhs/tenant'

let current: RequestContext
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/auth', () => ({ requireRequestContext: async () => current }))

import { and, desc, eq } from 'drizzle-orm'
import { createClient, withTenant } from '@beaconhs/db'
import {
  formResponses,
  formTemplates,
  formTemplateVersions,
  tenants,
  tenantUsers,
  users,
} from '@beaconhs/db/schema'
import { advanceWorkflowStep } from '@/app/(app)/apps/responses/[id]/_actions'
import { finalizeResponse } from '@/app/(app)/apps/responses/[id]/_lifecycle-actions'
import { submitFormResponseLifecycle } from './form-response-lifecycle'

const url = process.env.DATABASE_URL
const adminUrl = process.env.SUPERADMIN_DATABASE_URL
for (const value of [url, adminUrl]) {
  if (!value || !['localhost', '127.0.0.1', '::1', '[::1]'].includes(new URL(value).hostname))
    throw new Error('This test requires an isolated localhost database')
}
const app = createClient({ url, max: 2 })
const admin = createClient({ url: adminUrl, max: 2 })
const tenantId = randomUUID()
const userId = randomUUID()
const membershipId = randomUUID()

function as(...permissions: string[]): RequestContext {
  current = {
    tenantId,
    userId,
    membership: { id: membershipId, displayName: 'Member' },
    personId: null,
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

beforeAll(async () => {
  await admin.db.insert(tenants).values({ id: tenantId, slug: tenantId, name: 'Test' })
  await admin.db.insert(users).values({ id: userId, name: 'U', email: `${userId}@example.com` })
  await admin.db.insert(tenantUsers).values({ id: membershipId, tenantId, userId })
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

const submit = {
  key: 'submit',
  title: { en: 'Submit' },
  assignee: { type: 'expression' as const, expr: '$submitter' },
}
type Locking = { enabled: boolean; trigger?: string; autoLockOnFinalize?: boolean }

/** Submits one new response and one saved draft of an app, and finalises a live record; returns whether each got locked. */
async function submitAll(locking: Locking, steps = [submit]) {
  const db = admin.db
  const [template] = await db
    .insert(formTemplates)
    .values({
      tenantId,
      key: randomUUID(),
      name: 'App',
      status: 'published',
      recordConfig: { locking },
    })
    .returning()
  const templateId = template!.id
  const [version] = await db
    .insert(formTemplateVersions)
    .values({
      tenantId,
      templateId,
      version: 1,
      publishedAt: new Date(),
      schema: {
        schemaVersion: 1,
        title: { en: 'App' },
        sections: [{ id: 'main', fields: [{ id: 'note', type: 'text', label: { en: 'Note' } }] }],
        workflow: {
          steps,
        },
      },
    })
    .returning()
  const [draft] = await db
    .insert(formResponses)
    .values({
      tenantId,
      templateId,
      templateVersionId: version!.id,
      status: 'draft',
      submittedBy: membershipId,
    })
    .returning()
  const locked: { locked: boolean; by: string | null; at: boolean }[] = []
  for (const responseId of [null, draft!.id]) {
    const result = await submitFormResponseLifecycle(
      as('forms.response.create', 'forms.response.update.own'),
      { templateId, responseId, data: { note: 'Done' } },
    )
    if (!result.ok) throw new Error(JSON.stringify(result.errors))
    const [row] = await db
      .select()
      .from(formResponses)
      .where(eq(formResponses.id, result.responseId))
    locked.push({ locked: row!.locked, by: row!.lockedByTenantUserId, at: !!row!.lockedAt })
  }
  const [live] = await db
    .insert(formResponses)
    .values({
      tenantId,
      templateId,
      templateVersionId: version!.id,
      status: 'in_progress',
      submittedBy: membershipId,
      data: { note: 'Done' },
    })
    .returning()
  const form = new FormData()
  form.set('responseId', live!.id)
  await finalizeResponse(form)
  const [row] = await db.select().from(formResponses).where(eq(formResponses.id, live!.id))
  expect(row!.status).toBe('submitted')
  locked.push({ locked: row!.locked, by: row!.lockedByTenantUserId, at: !!row!.lockedAt })
  return locked
}

const isLocked = { locked: true, by: membershipId, at: true }
const isOpen = { locked: false, by: null, at: false }

it('locks a submitted record when its app locks records on finalise', async () => {
  expect(await submitAll({ enabled: true, autoLockOnFinalize: true })).toEqual([
    isLocked,
    isLocked,
    isLocked,
  ])
  expect(await submitAll({ enabled: true, trigger: 'on_finalize' })).toEqual([
    isLocked,
    isLocked,
    isLocked,
  ])
})

it('leaves the record open when locking is off or manual', async () => {
  expect(await submitAll({ enabled: false, autoLockOnFinalize: true })).toEqual([
    isOpen,
    isOpen,
    isOpen,
  ])
  expect(await submitAll({ enabled: true, trigger: 'manual' })).toEqual([isOpen, isOpen, isOpen])
})

it('waits for the sign-off steps, and locks when the last one is done', async () => {
  // Every step is advanced by a super admin, so only the lock can stop them.
  const byRole = {
    key: 'approve',
    title: { en: 'Approve' },
    assignee: { type: 'role', role: 'supervisor' },
  }
  const locking = { enabled: true, trigger: 'on_finalize' }
  expect(await submitAll(locking, [submit, byRole] as never)).toEqual([isOpen, isOpen, isOpen])

  const waiting = await admin.db
    .select({ id: formResponses.id })
    .from(formResponses)
    .where(and(eq(formResponses.tenantId, tenantId), eq(formResponses.locked, false)))
    .orderBy(desc(formResponses.createdAt))
    .limit(3)
  current = { ...current, isSuperAdmin: true }
  for (const { id } of waiting) {
    const rowOf = async () =>
      (await admin.db.select().from(formResponses).where(eq(formResponses.id, id)))[0]!
    expect(await advanceWorkflowStep({ responseId: id, currentStepKey: 'submit' })).toMatchObject({
      ok: true,
      closed: false,
    })
    expect((await rowOf()).locked).toBe(false)
    expect(await advanceWorkflowStep({ responseId: id, currentStepKey: 'approve' })).toMatchObject({
      ok: true,
      closed: true,
    })
    expect(await rowOf()).toMatchObject({
      status: 'closed',
      locked: true,
      lockedByTenantUserId: membershipId,
    })
  }
})
