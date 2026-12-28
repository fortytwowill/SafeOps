import { randomUUID } from 'node:crypto'
import { afterAll, expect, it } from 'vitest'
import { createClient, type Database } from '@beaconhs/db'
import { formResponses, formTemplates, formTemplateVersions, tenants } from '@beaconhs/db/schema'
import { loadBeaconReportCatalog, runBeaconReport } from '@beaconhs/reports/server'
import { discoverEntitiesWithScopedApps } from './custom-fields'

const url = process.env.SUPERADMIN_DATABASE_URL
if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname))
  throw new Error('Session source tests require an isolated localhost database')
const admin = createClient({ url, max: 1 })
afterAll(() => admin.sql.end())

class Rollback extends Error {}

it('shows monitored sessions only of the apps the caller may open', async () => {
  const seen: Record<string, unknown> = {}
  await admin.db
    .transaction(async (transaction) => {
      const tx = transaction as unknown as Database
      const tenantId = randomUUID()
      await tx.insert(tenants).values({ id: tenantId, slug: tenantId, name: 'Sessions' })
      const apps: { id: string; name: string }[] = []
      for (const name of ['Open app', 'Restricted app']) {
        const id = randomUUID()
        const versionId = randomUUID()
        await tx
          .insert(formTemplates)
          .values({ id, tenantId, key: name, name, status: 'published' })
        await tx.insert(formTemplateVersions).values({
          id: versionId,
          tenantId,
          templateId: id,
          version: 1,
          schema: {} as never,
        })
        await tx.insert(formResponses).values({
          tenantId,
          templateId: id,
          templateVersionId: versionId,
          monitorStatus: 'active',
          data: {},
        })
        apps.push({ id, name })
      }

      const read = async (allowed: typeof apps) => {
        const sources = await discoverEntitiesWithScopedApps(tx, allowed)
        if (!sources.some((source) => source.key === 'monitored_sessions')) return null
        const catalog = await loadBeaconReportCatalog(tx, sources)
        const report = await runBeaconReport(
          tx,
          tenantId,
          { entity: 'monitored_sessions', mode: 'rows', columns: ['app_name'] } as never,
          catalog,
        )
        const text = JSON.stringify(report)
        // The filter list of the report builder must not name the other apps either.
        const filterText = JSON.stringify(
          catalog.entities.find((entity) => entity.key === 'monitored_sessions'),
        )
        for (const { name } of apps) expect(filterText.includes(name)).toBe(text.includes(name))
        return apps.map(({ name }) => text.includes(name))
      }
      seen.one = await read([apps[0]!])
      seen.none = await read([])
      // Far more apps than one tenant has must still compile.
      seen.many = await read([
        ...apps,
        ...Array.from({ length: 300 }, (_, i) => ({ id: randomUUID(), name: `App ${i}` })),
      ])
      throw new Rollback()
    })
    .catch((error) => {
      if (!(error instanceof Rollback)) throw error
    })
  expect(seen).toEqual({ one: [true, false], none: null, many: [true, true] })
})
