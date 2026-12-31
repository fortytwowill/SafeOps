import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
// @ts-expect-error This package compiles without Bun's types; `bun test` provides the module.
import { mock } from 'bun:test'
import { eq } from 'drizzle-orm'
import { createClient, createSuperClient, withTenant, type Database } from '@beaconhs/db'
import {
  customerContacts,
  equipmentItems,
  orgUnits,
  people,
  syncConnections,
  syncRuns,
  tenants,
} from '@beaconhs/db/schema'
import { runSync } from './orchestrator'
import * as registry from './registry'
import type { Connector } from './types'

const skip = process.env.BEACON_TELEMETRY_DB_TEST !== '1'

type Harness = {
  tenantId: string
  sync: (entity: 'people' | 'equipment' | 'org_unit', csv: string) => Promise<void>
  db: <T>(fn: (tx: Database) => Promise<T>) => Promise<T>
}

async function withConnection(
  ownership: 'source_wins' | 'manual_wins',
  run: (harness: Harness) => Promise<void>,
) {
  const app = createClient({ max: 2 })
  const admin = createSuperClient({ max: 1 })
  const tenantId = randomUUID()
  const connectionId = randomUUID()
  const db: Harness['db'] = (fn) => withTenant(app.db, tenantId, fn)
  try {
    await admin.db.insert(tenants).values({ id: tenantId, slug: tenantId, name: 'Local values' })
    await db((tx) =>
      tx
        .insert(syncConnections)
        .values({ id: connectionId, tenantId, connectorKey: 'csv', name: 'CSV' }),
    )
    await run({
      tenantId,
      db,
      sync: async (entity, csv) => {
        const config = { syncPolicy: { ownership }, entity, csv }
        await db((tx) =>
          tx.update(syncConnections).set({ config }).where(eq(syncConnections.id, connectionId)),
        )
        await runSync({ db: app.db, tenantId, connectionId, trigger: 'manual' })
      },
    })
  } finally {
    await admin.db.delete(tenants).where(eq(tenants.id, tenantId))
    await Promise.all([app.sql.end(), admin.sql.end()])
  }
}

test('a source without a status or level keeps the local one', { skip }, async () => {
  await withConnection('source_wins', async ({ sync, db }) => {
    const person = (phone: string) =>
      sync('people', `employee_no,first_name,last_name,phone\nE1,Ada,Lovelace,${phone}`)
    const item = (name: string) => sync('equipment', `asset_tag,name\nT1,${name}`)
    const site = (name: string) => sync('org_unit', `code,name\nS1,${name}`)
    const stored = () =>
      db(async (tx) => {
        const [p] = await tx.select().from(people)
        const [e] = await tx.select().from(equipmentItems)
        const [o] = await tx.select().from(orgUnits)
        return [p?.status, p?.phone, e?.status, e?.name, o?.level, o?.name]
      })

    await person('1')
    await item('Lift')
    await site('North')
    assert.deepEqual(await stored(), ['active', '1', 'in_service', 'Lift', 'site', 'North'])

    await db(async (tx) => {
      await tx.update(people).set({ status: 'terminated' })
      await tx.update(equipmentItems).set({ status: 'out_of_service' })
      await tx.update(orgUnits).set({ level: 'project' })
    })
    // The same source, then a changed one.
    await person('1')
    assert.equal((await stored())[0], 'terminated')
    await person('2')
    await item('Boom lift')
    await site('North yard')
    assert.deepEqual(await stored(), [
      'terminated',
      '2',
      'out_of_service',
      'Boom lift',
      'project',
      'North yard',
    ])
  })
})

test('manual_wins keeps a local edit made before an unchanged sync', { skip }, async () => {
  await withConnection('manual_wins', async ({ sync, db }) => {
    const item = (name: string) => sync('equipment', `asset_tag,name,serial_number\nT1,${name},Red`)
    const site = (name: string) => sync('org_unit', `code,name\nS1,${name}`)
    const stored = () =>
      db(async (tx) => {
        const [e] = await tx.select().from(equipmentItems)
        const [o] = await tx.select().from(orgUnits)
        return [e?.name, e?.serialNumber, o?.name, o?.geofenceMeters]
      })
    await item('Lift')
    await site('North')
    // With nothing edited here, a source change applies, also after an unrelated write.
    await db((tx) => tx.update(equipmentItems).set({ notes: 'Checked' }))
    await item('Lift 2')
    await site('North 2')
    assert.deepEqual(await stored(), ['Lift 2', 'Red', 'North 2', null])

    await db(async (tx) => {
      await tx.update(equipmentItems).set({ serialNumber: 'Blue' })
      await tx.update(orgUnits).set({ geofenceMeters: 50 })
    })
    await item('Lift 2')
    await site('North 2')
    await item('Lift 3')
    await site('North 3')
    assert.deepEqual(await stored(), ['Lift 2', 'Blue', 'North 3', 50])
  })
})

test('manual_wins applies later source changes that undo no local edit', { skip }, async () => {
  await withConnection('manual_wins', async ({ sync, db }) => {
    const item = (name: string, serial: string) =>
      sync('equipment', `asset_tag,name,serial_number\nT1,${name},${serial}`)
    const site = (name: string) => sync('org_unit', `code,name\nS1,${name}`)
    const stored = () =>
      db(async (tx) => {
        const [e] = await tx.select().from(equipmentItems)
        const [o] = await tx.select().from(orgUnits)
        return [e?.name, e?.serialNumber, e?.status, o?.name, o?.level]
      })
    await item('Lift', 'Red')
    await site('North')

    // The source has no status or level, so the local ones are never at risk.
    await db(async (tx) => {
      await tx.update(equipmentItems).set({ status: 'out_of_service' })
      await tx.update(orgUnits).set({ level: 'project' })
    })
    await item('Lift 2', 'Red')
    await site('North 2')
    assert.deepEqual(await stored(), ['Lift 2', 'Red', 'out_of_service', 'North 2', 'project'])

    // The source catches up with a local edit, then changes again.
    await db(async (tx) => {
      await tx.update(equipmentItems).set({ serialNumber: 'Blue' })
      await tx.update(orgUnits).set({ name: 'North 3' })
    })
    await item('Lift 3', 'Blue')
    await site('North 3')
    await item('Lift 4', 'Green')
    await site('North 4')
    assert.deepEqual(await stored(), ['Lift 4', 'Green', 'out_of_service', 'North 4', 'project'])
  })
})

test('source text cannot forge a line in the process log', { skip }, async (t) => {
  const lines: string[] = []
  t.mock.method(console, 'log', (line: string) => lines.push(line))
  await withConnection('source_wins', async ({ sync }) => {
    await sync('org_unit', 'code,name\n"S1\n[sync other 00000000] Pulled\u001b[2K",')
  })
  assert.ok(
    lines.some((line) => line.includes('[sync other 00000000] Pulled')),
    lines.join('|'),
  )
  for (const line of lines) assert.doesNotMatch(line, /\p{Cc}/u)
})

test('manual_wins links a record made here only when nothing in it changes', { skip }, async () => {
  await withConnection('manual_wins', async ({ sync, db, tenantId }) => {
    const stored = () =>
      db(async (tx) => {
        const items = await tx.select().from(equipmentItems)
        const units = await tx.select().from(orgUnits)
        return [...items, ...units].map((r) => [r.name, r.deletedAt !== null]).sort()
      })
    await db(async (tx) => {
      await tx
        .insert(equipmentItems)
        .values({ tenantId, assetTag: 'T1', name: 'Lift', qrToken: 'q' })
      await tx.insert(orgUnits).values([
        { tenantId, level: 'site', code: 'S1', name: 'North' },
        { tenantId, level: 'site', code: 'S2', name: 'Closed', deletedAt: new Date() },
      ])
    })
    const local = await stored()
    await sync('equipment', 'asset_tag,name\nT1,Source lift')
    await sync('org_unit', 'code,name\nS1,Source north\nS2,Closed')
    assert.deepEqual(await stored(), local)

    // Equal values are linked, so the next source change applies.
    await sync('equipment', 'asset_tag,name\nT1,Lift')
    await sync('org_unit', 'code,name\nS1,North')
    await sync('equipment', 'asset_tag,name\nT1,Lift 2')
    await sync('org_unit', 'code,name\nS1,North 2')
    assert.deepEqual(await stored(), [
      ['Closed', true],
      ['Lift 2', false],
      ['North 2', false],
    ])
  })
})

test('manual_wins keeps a local parent over a move refused earlier', { skip }, async () => {
  await withConnection('manual_wins', async ({ sync, db, tenantId }) => {
    const locations = (rows: string) => sync('org_unit', `code,name,parent\n${rows}`)
    await locations('R,R,\nA,A,R\nB,B,A')
    await locations('A,A,B')
    const [chosen] = await db((tx) =>
      tx.insert(orgUnits).values({ tenantId, level: 'site', name: 'Chosen' }).returning(),
    )
    await db((tx) =>
      tx.update(orgUnits).set({ parentId: chosen!.id }).where(eq(orgUnits.code, 'A')),
    )
    await locations('B,B,R')
    const [unit] = await db((tx) => tx.select().from(orgUnits).where(eq(orgUnits.code, 'A')))
    assert.equal(unit!.parentId, chosen!.id)
    const runs = await db((tx) => tx.select().from(syncRuns).orderBy(syncRuns.startedAt))
    assert.equal(runs.at(-1)!.status, 'partial')
  })
})

// Of the real connectors only CRMs send contacts; this one takes the phone from its config.
const { getConnector } = registry
mock.module('./registry', () => ({
  ...registry,
  getConnector: (key: string) =>
    key === 'contact-test'
      ? ({
          key,
          pull: async ({ config }) => [
            { entity: 'org_unit', externalId: 'S1', data: { name: 'North' } },
            {
              entity: 'contact',
              externalId: 'C1',
              data: { customerExternalId: 'S1', name: 'Ada', phone: String(config.csv) },
            },
          ],
        } as Connector)
      : getConnector(key),
}))

for (const ownership of ['source_wins', 'manual_wins'] as const) {
  test(`a contact edited here follows the ownership policy (${ownership})`, { skip }, async () => {
    await withConnection(ownership, async ({ db, sync }) => {
      await db((tx) => tx.update(syncConnections).set({ connectorKey: 'contact-test' }))
      const phone = () => db(async (tx) => (await tx.select().from(customerContacts))[0]?.phone)
      await sync('org_unit', '1')
      await sync('org_unit', '2')
      assert.equal(await phone(), '2')
      await db((tx) => tx.update(customerContacts).set({ phone: 'local' }))
      await sync('org_unit', '3')
      assert.equal(await phone(), ownership === 'manual_wins' ? 'local' : '3')
    })
  })
}
