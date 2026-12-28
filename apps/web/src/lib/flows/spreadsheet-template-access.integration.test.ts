import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import type { RequestContext } from '@beaconhs/tenant'

let current: RequestContext
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/auth', () => ({ requireRequestContext: async () => current }))

import { eq } from 'drizzle-orm'
import { createClient, withTenant } from '@beaconhs/db'
import {
  attachments,
  formAutomations,
  incidentAttachments,
  incidents,
  storageObjectDeletionOutbox,
  tenants,
  users,
} from '@beaconhs/db/schema'
import { emptyAutomationGraph, type AutomationGraph } from '@beaconhs/forms-core'
import { listSpreadsheetTemplates, saveFlow, setFlowEnabled } from './flow-crud'

const url = process.env.DATABASE_URL
const adminUrl = process.env.SUPERADMIN_DATABASE_URL
for (const value of [url, adminUrl]) {
  if (!value || !['localhost', '127.0.0.1', '::1', '[::1]'].includes(new URL(value).hostname))
    throw new Error('Flow template tests require an isolated localhost database')
}
const app = createClient({ url, max: 2 })
const admin = createClient({ url: adminUrl, max: 2 })
const tenantId = randomUUID()
const flowId = randomUUID()
const userId = randomUUID()
const openId = randomUUID()
const hiddenId = randomUUID()

function as(...permissions: string[]) {
  current = {
    tenantId,
    userId,
    membership: { id: randomUUID(), displayName: 'Author' },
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

function graph(templateAttachmentId: string): AutomationGraph {
  return {
    ...emptyAutomationGraph(),
    nodes: [
      {
        id: 'trigger',
        position: { x: 0, y: 0 },
        data: { kind: 'trigger', trigger: { trigger: 'on_submit' } },
      },
      {
        id: 'email',
        position: { x: 0, y: 100 },
        data: {
          kind: 'action',
          action: {
            action: 'send_email',
            mode: 'inline',
            subject: 'Journal',
            bodyTemplate: 'Journal',
            to: [{ type: 'literal', email: 'me@example.com' }],
            spreadsheetAttachments: [{ templateAttachmentId }],
          },
        },
      },
    ],
    edges: [{ id: 'edge', source: 'trigger', target: 'email', sourceHandle: 'next' }],
  }
}

beforeAll(async () => {
  await admin.db
    .insert(users)
    .values({ id: userId, name: 'Author', email: `${userId}@example.com` })
  await admin.db.insert(tenants).values({ id: tenantId, slug: tenantId, name: 'Templates' })
  for (const id of [openId, hiddenId])
    await admin.db.insert(attachments).values({
      id,
      tenantId,
      kind: 'document',
      r2Key: `t/${tenantId}/${id}`,
      contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      sizeBytes: 1,
      filename: `${id}.xlsx`,
    })
  const [incident] = await admin.db
    .insert(incidents)
    .values({
      tenantId,
      reference: 'INC-1',
      title: 'Fall',
      type: 'injury',
      severity: 'no_injury',
      occurredAt: new Date(),
    })
    .returning()
  await admin.db
    .insert(incidentAttachments)
    .values({ tenantId, incidentId: incident!.id, attachmentId: hiddenId })
  await admin.db.insert(formAutomations).values({
    id: flowId,
    tenantId,
    subjectType: 'module',
    subjectKey: 'journals',
    name: 'Flow',
    graph: emptyAutomationGraph(),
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

it('offers and saves only spreadsheet templates the flow author can open', async () => {
  const journals = { type: 'module', key: 'journals' } as const
  as()
  expect(await listSpreadsheetTemplates(journals)).toEqual([])
  as('journals.assign')
  expect((await listSpreadsheetTemplates(journals)).map((file) => file.id)).toEqual([openId])

  expect(await saveFlow(flowId, graph(openId))).toEqual({ ok: true })
  const refused = { ok: false, error: expect.stringMatching(/spreadsheet template/) }
  expect(await saveFlow(flowId, graph(hiddenId))).toEqual(refused)
  expect(await saveFlow(flowId, graph('not-a-file'))).toEqual(refused)

  as('journals.assign', 'incidents.read.all')
  expect(await saveFlow(flowId, graph(hiddenId))).toEqual({ ok: true })
  // Another manager who cannot open that file can still change the rest of the flow.
  as('journals.assign')
  expect(await saveFlow(flowId, graph(hiddenId))).toEqual({ ok: true })
  expect(await setFlowEnabled(flowId, true)).toEqual(refused)
})

it('sends the design the server compiled, not the HTML the browser posted', async () => {
  as('*', 'journals.assign')
  const design = (extra: Record<string, unknown>) => {
    const next = graph(openId)
    const node = next.nodes[1]!
    if (node.data.kind === 'action')
      node.data.action = {
        action: 'send_email',
        mode: 'design',
        subjectTemplate: 'Journal',
        to: [{ type: 'literal', email: 'me@example.com' }],
        ...extra,
      } as typeof node.data.action
    return next
  }
  const stored = async () => {
    const [row] = await admin.db
      .select({ graph: formAutomations.graph })
      .from(formAutomations)
      .where(eq(formAutomations.id, flowId))
    return JSON.stringify(row!.graph)
  }
  const posted = '<form action="https://evil.test"><script>x()</script></form>'
  expect(
    await saveFlow(flowId, design({ sourceHtml: '<p>Hello</p>', compiledHtml: posted })),
  ).toEqual({ ok: true })
  expect(await stored()).toMatch(/"compiledHtml":"[^"]*Hello/)
  expect(await stored()).not.toContain('evil.test')
  await saveFlow(flowId, design({ compiledHtml: `<p>Kept</p>${posted}` }))
  expect(await stored()).toContain('Kept')
  expect(await stored()).not.toContain('evil.test')

  // A graph stored before this rule is compiled again when it is turned on.
  await admin.db
    .update(formAutomations)
    .set({
      enabled: false,
      graph: design({ sourceHtml: '<p>Hello</p>', compiledHtml: posted }) as never,
    })
    .where(eq(formAutomations.id, flowId))
  expect(await setFlowEnabled(flowId, true)).toEqual({ ok: true })
  expect(await stored()).not.toContain('evil.test')
})
