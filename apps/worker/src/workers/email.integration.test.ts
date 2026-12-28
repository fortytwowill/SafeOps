import { randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { Job } from 'bullmq'
import type { Database } from '@beaconhs/db'
import type { EmailJobData } from '@beaconhs/jobs'

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0]

const state = vi.hoisted(() => ({
  pools: [] as Array<{ end: () => Promise<void> }>,
  sentFrom: [] as string[],
}))

vi.mock('@beaconhs/db', async (load) => {
  const actual = await load<typeof import('@beaconhs/db')>()
  for (const value of [process.env.DATABASE_URL, process.env.SUPERADMIN_DATABASE_URL])
    if (!value || !['localhost', '127.0.0.1', '::1', '[::1]'].includes(new URL(value).hostname))
      throw new Error('Email worker tests require an isolated localhost database')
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
// Only the network send is replaced; provider resolution stays real.
vi.mock('@beaconhs/emails', async (load) => ({
  ...(await load<typeof import('@beaconhs/emails')>()),
  sendVia: async (transport: { from: string }) => {
    state.sentFrom.push(transport.from)
    return { id: 'test-message' }
  },
}))

import { db, withSuperAdmin } from '@beaconhs/db'
import { PLATFORM_SETTINGS_ID, platformSettings, tenants } from '@beaconhs/db/schema'
import { processEmail } from './email'

const tenantId = randomUUID()
const smtp = (from: string) => ({
  enabled: true,
  provider: 'smtp',
  smtpHost: 'localhost',
  smtpPort: 1025,
  fromEmail: from,
})
let previous: typeof platformSettings.$inferSelect | undefined

beforeAll(async () => {
  await withSuperAdmin(db, async (tx) => {
    ;[previous] = await tx
      .select()
      .from(platformSettings)
      .where(eq(platformSettings.id, PLATFORM_SETTINGS_ID))
    const email = { ...smtp('platform@example.test'), mode: 'tenant_optional' }
    await tx
      .insert(platformSettings)
      .values({ id: PLATFORM_SETTINGS_ID, email })
      .onConflictDoUpdate({ target: platformSettings.id, set: { email } })
    await tx.insert(tenants).values({
      id: tenantId,
      slug: tenantId,
      name: 'Own mail provider',
      settings: { email: smtp('tenant@example.test') },
    })
  })
})

afterAll(async () => {
  try {
    await withSuperAdmin(db, async (tx) => {
      await tx.delete(tenants).where(eq(tenants.id, tenantId))
      if (previous)
        await tx
          .update(platformSettings)
          .set({ email: previous.email })
          .where(eq(platformSettings.id, PLATFORM_SETTINGS_ID))
      else await tx.delete(platformSettings).where(eq(platformSettings.id, PLATFORM_SETTINGS_ID))
    })
  } finally {
    await Promise.all(state.pools.map((pool) => pool.end()))
  }
})

async function providerFor(category: string, html: string) {
  state.sentFrom.length = 0
  await processEmail({
    id: randomUUID(),
    attemptsMade: 0,
    opts: {},
    data: {
      to: 'person@example.test',
      subject: 'Proof',
      html,
      text: 'Proof',
      meta: { tenantId, category },
    },
  } as Job<EmailJobData>)
  return state.sentFrom
}

describe('email provider choice', () => {
  it('sends a tenant notification through the tenant provider', async () => {
    expect(await providerFor('incident', '<p>Hello</p>')).toEqual(['tenant@example.test'])
  })

  it('never hands a sign-in link to the tenant provider', async () => {
    expect(await providerFor('auth', '<p>Sign in</p>')).toEqual(['platform@example.test'])
  })

  it('does not let the text of a tenant email choose the platform provider', async () => {
    expect(await providerFor('ca', '<p>Note: see /api/auth/ in the log</p>')).toEqual([
      'tenant@example.test',
    ])
  })
})
