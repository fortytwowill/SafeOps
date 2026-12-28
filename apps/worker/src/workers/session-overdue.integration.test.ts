import { randomUUID } from 'node:crypto'
import { eq, inArray } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Job } from 'bullmq'
import type { Database } from '@beaconhs/db'
import type { AutomationPlan } from '@beaconhs/forms-core'
import type { ScheduledTick } from '@beaconhs/jobs'

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0]
type Added = { queue: string; data: Record<string, unknown> }
type AutomationAction = AutomationPlan['actions'][number]

const state = vi.hoisted(() => ({
  pools: [] as Array<{ end: () => Promise<void> }>,
  // BullMQ ignores a second add with the same job id; the fake keeps that rule.
  jobs: new Map<string, unknown>(),
  outage: null as null | string,
}))

vi.mock('@beaconhs/db', async (load) => {
  const actual = (await load()) as typeof import('@beaconhs/db')
  for (const value of [process.env.DATABASE_URL, process.env.SUPERADMIN_DATABASE_URL])
    if (!value || !['localhost', '127.0.0.1', '::1', '[::1]'].includes(new URL(value).hostname))
      throw new Error('Overdue scan tests require an isolated localhost database')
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
// Only Redis is replaced; the real enqueue validation still runs.
vi.mock('bullmq', async (load) => ({
  ...((await load()) as typeof import('bullmq')),
  Queue: class {
    constructor(private queue: string) {}
    async add(_name: string, data: Record<string, unknown>, opts?: { jobId?: string }) {
      if (state.outage && data.tenantId === state.outage) throw new Error('Redis unavailable')
      const id = `${this.queue}:${opts?.jobId ?? randomUUID()}`
      if (!state.jobs.has(id)) state.jobs.set(id, { queue: this.queue, data })
    }
    async addBulk(
      jobs: { name: string; data: Record<string, unknown>; opts?: { jobId?: string } }[],
    ) {
      for (const job of jobs) await this.add(job.name, job.data, job.opts)
    }
  },
}))

import { db, withSuperAdmin } from '@beaconhs/db'
import {
  formAutomations,
  formResponses,
  formTemplates,
  formTemplateVersions,
  roleAssignments,
  roles,
  tenants,
  tenantUsers,
  users,
} from '@beaconhs/db/schema'
import { processScheduledTick } from './scheduled'

const tenantIds: string[] = []
const userIds: string[] = []

beforeEach(() => {
  state.jobs.clear()
  state.outage = null
})

afterAll(async () => {
  try {
    await withSuperAdmin(db, async (tx) => {
      if (tenantIds.length) await tx.delete(tenants).where(inArray(tenants.id, tenantIds))
      if (userIds.length) await tx.delete(users).where(inArray(users.id, userIds))
    })
  } finally {
    await Promise.all(state.pools.map((pool) => pool.end()))
  }
})

// Oldest first: the scan reads sessions in due order, so earlier seeds are read first.
let due = Date.parse('2000-01-01T00:00:00Z')

async function session(flows: AutomationAction[][], data: Record<string, unknown> = {}) {
  const tenantId = randomUUID()
  const templateId = randomUUID()
  const templateVersionId = randomUUID()
  const responseId = randomUUID()
  const userId = randomUUID()
  const memberId = randomUUID()
  const roleId = randomUUID()
  tenantIds.push(tenantId)
  userIds.push(userId)
  due += 60_000
  await withSuperAdmin(db, async (tx) => {
    await tx.insert(tenants).values({ id: tenantId, slug: tenantId, name: 'Overdue' })
    await tx.insert(users).values({ id: userId, name: 'Lead', email: `${userId}@example.test` })
    await tx.insert(tenantUsers).values({ id: memberId, tenantId, userId, status: 'active' })
    await tx.insert(roles).values({ id: roleId, tenantId, key: 'lead', name: 'Lead' })
    await tx
      .insert(roleAssignments)
      .values({ tenantId, tenantUserId: memberId, roleId, scope: { type: 'tenant' } })
    await tx
      .insert(formTemplates)
      .values({ id: templateId, tenantId, key: templateId, name: 'Lone work' })
    await tx.insert(formTemplateVersions).values({
      id: templateVersionId,
      tenantId,
      templateId,
      version: 1,
      schema: {
        schemaVersion: 1,
        title: { en: 'Lone work' },
        sections: [],
        workflow: { steps: [] },
      },
    })
    await tx.insert(formResponses).values({
      id: responseId,
      tenantId,
      templateId,
      templateVersionId,
      data,
      monitorStatus: 'active',
      nextCheckinDueAt: new Date(due),
    })
    for (const [n, actions] of flows.entries()) {
      const ids = actions.map((_, i) => `a${i}`)
      await tx.insert(formAutomations).values({
        tenantId,
        templateId,
        name: `flow ${n}`,
        graph: {
          schemaVersion: 1,
          nodes: [
            {
              id: 't',
              position: { x: 0, y: 0 },
              data: { kind: 'trigger', trigger: { trigger: 'session_overdue' } },
            },
            ...actions.map((action, i) => ({
              id: ids[i]!,
              position: { x: 0, y: 0 },
              data: { kind: 'action' as const, action },
            })),
          ],
          edges: ids.map((id) => ({ id: `e-${id}`, source: 't', target: id })),
        },
      })
    }
  })
  return { tenantId, responseId }
}

// By default more sessions than one tick may escalate, all due at the same moment as the original.
async function addCopies(responseId: string, set: { deletedAt?: Date } = {}, count = 500) {
  await withSuperAdmin(db, async (tx) => {
    const [row] = await tx.select().from(formResponses).where(eq(formResponses.id, responseId))
    await tx
      .insert(formResponses)
      .values(Array.from({ length: count }, () => ({ ...row!, ...set, id: randomUUID() })))
  })
}

const notify = (message: string): AutomationAction => ({
  action: 'notify_role',
  role: 'lead',
  message,
  channel: 'in_app',
})
const email = (to: string): AutomationAction => ({
  action: 'send_email',
  to: [{ type: 'literal', email: to }],
  subject: 'Overdue',
  bodyTemplate: 'Check in',
})

const scan = () =>
  processScheduledTick({ data: { kind: 'form_session_overdue_scan' } } as Job<ScheduledTick>)

async function status(responseId: string) {
  const [row] = await withSuperAdmin(db, (tx) =>
    tx
      .select({ status: formResponses.monitorStatus })
      .from(formResponses)
      .where(eq(formResponses.id, responseId)),
  )
  return row?.status
}

const sent = (tenantId: string) =>
  [...(state.jobs.values() as Iterable<Added>)]
    .map((job) => job.data as { tenantId?: string; meta?: { tenantId?: string } } & Added['data'])
    .filter((data) => (data.tenantId ?? data.meta?.tenantId) === tenantId)

describe('monitored session overdue scan', () => {
  it('escalates every session when flows carry bad recipients or over-long messages', async () => {
    const long = await session([[notify('Note: {{note}}')]], { note: 'x'.repeat(600) })
    const listed = await session([[email('a@, one@example.test; two@example.test')]])
    const invalid = await session([[email('x@')]])
    const good = await session([[notify('Check in')]])

    await scan()

    for (const s of [long, listed, invalid, good])
      expect(await status(s.responseId)).toBe('escalated')
    expect((sent(long.tenantId)[0]?.title as string).length).toBe(500)
    expect(
      sent(listed.tenantId)
        .map((d) => d.to)
        .sort(),
    ).toEqual(['one@example.test', 'two@example.test'])
    expect(sent(invalid.tenantId)).toEqual([])
    expect(sent(good.tenantId)).toHaveLength(1)
  })

  it('keeps the configured recipient when a field holds a flood of addresses', async () => {
    const cc = Array.from({ length: 1_100 }, (_, i) => `p${i}@example.test`).join(',')
    const flooded = await session(
      [
        [
          {
            action: 'send_email',
            to: [
              { type: 'field', field: 'cc' },
              { type: 'literal', email: 'lead@example.test' },
            ],
            subject: 'Overdue',
            bodyTemplate: 'Check in',
          },
        ],
      ],
      { cc },
    )

    await scan()

    const to = sent(flooded.tenantId).map((d) => d.to)
    expect(to).toContain('lead@example.test')
    expect(to).toHaveLength(51)
  })

  it('stops emailing typed addresses once the hourly budget of the submitter is spent', async () => {
    const field: AutomationAction = {
      action: 'send_email',
      to: [
        { type: 'field', field: 'cc' },
        { type: 'literal', email: 'lead@example.test' },
      ],
      subject: 'Overdue',
      bodyTemplate: 'Check in',
    }
    const first = Array.from({ length: 50 }, (_, i) => `q${i}@example.test`).join(',')
    const s = await session([[field]], { cc: first })
    await withSuperAdmin(db, async (tx) => {
      const [member] = await tx
        .select({ id: tenantUsers.id })
        .from(tenantUsers)
        .where(eq(tenantUsers.tenantId, s.tenantId))
      await tx
        .update(formResponses)
        .set({ submittedBy: member!.id })
        .where(eq(formResponses.id, s.responseId))
    })
    await addCopies(s.responseId, {}, 3)

    await scan()

    const to = sent(s.tenantId).map((d) => d.to)
    expect(to.filter((address) => address === 'lead@example.test')).toHaveLength(4)
    expect(to.filter((address) => address === 'q0@example.test')).toHaveLength(2)
  })

  it('sends the default alert when record content makes the email impossible to render', async () => {
    const huge = await session(
      [
        [
          {
            action: 'send_email',
            to: [{ type: 'literal', email: 'lead@example.test' }],
            subject: 'Overdue',
            bodyTemplate: 'Note: {{note}}',
          },
        ],
      ],
      { note: 'x'.repeat(2_100_000) },
    )

    await scan()

    expect(await status(huge.responseId)).toBe('escalated')
    const [mail, ...rest] = sent(huge.tenantId)
    expect(rest).toEqual([])
    expect(mail).toMatchObject({
      to: 'lead@example.test',
      subject: 'Monitored session check-in overdue',
    })
    expect(mail?.text).toContain(`http://localhost:3000/apps/responses/${huge.responseId}`)
  })

  it('skips only the action or flow that can never run', async () => {
    const mixed = await session([
      [{ action: 'create_capa', severity: 'high' } as unknown as AutomationAction, notify('One')],
      [notify('Two')],
    ])

    await scan()

    expect(await status(mixed.responseId)).toBe('escalated')
    expect(
      sent(mixed.tenantId)
        .map((d) => d.title)
        .sort(),
    ).toEqual(['One', 'Two'])
  })

  it('retries only the session whose publish failed, without duplicate sends', async () => {
    const broken = await session([[email('mail@example.test'), notify('Check in')]])
    const healthy = await session([[notify('Check in')]])
    state.outage = broken.tenantId

    await expect(scan()).rejects.toThrow('1 failed')

    expect(await status(broken.responseId)).toBe('active')
    expect(await status(healthy.responseId)).toBe('escalated')

    state.outage = null
    await scan()

    expect(await status(broken.responseId)).toBe('escalated')
    expect(sent(broken.tenantId)).toHaveLength(2)
    expect(sent(healthy.tenantId)).toHaveLength(1)
  })

  it('reaches a later session past a full tick of archived ones', { timeout: 60_000 }, async () => {
    const old = await session([])
    await addCopies(old.responseId, { deletedAt: new Date() })
    const later = await session([[notify('Check in')]])

    await scan()

    expect(await status(later.responseId)).toBe('escalated')
  })

  it('reaches a later session past a full tick of failing ones', { timeout: 60_000 }, async () => {
    const broken = await session([[notify('Check in')]])
    await addCopies(broken.responseId)
    const later = await session([[notify('Check in')]])
    state.outage = broken.tenantId
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})

    await expect(scan()).rejects.toThrow('501 failed')
    log.mockRestore()

    expect(await status(later.responseId)).toBe('escalated')
  })

  it('stops at its time limit and continues there on the next tick', async () => {
    // Clear what earlier cases left overdue: more than one tick may escalate.
    await scan()
    await scan()
    const broken = await session([[notify('Check in')]])
    await addCopies(broken.responseId, {}, 1)
    const later = await session([[notify('Check in')]])
    state.outage = broken.tenantId
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    // Every look at the clock is past the limit, so each tick handles one session.
    let now = Date.now()
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => (now += 60_000))

    try {
      await expect(scan()).rejects.toThrow('1 failed')
      await expect(scan()).rejects.toThrow('1 failed')
      expect(await status(later.responseId)).toBe('active')
      await scan()
      expect(await status(later.responseId)).toBe('escalated')

      // Having reached the end, the scan starts again from the oldest session.
      await scan()
      state.outage = null
      await scan()
      await scan()
      expect(await status(broken.responseId)).toBe('escalated')
    } finally {
      clock.mockRestore()
      log.mockRestore()
    }
  })
})
