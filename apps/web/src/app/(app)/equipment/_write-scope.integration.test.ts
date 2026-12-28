import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import type { RequestContext } from '@beaconhs/tenant'
const auth = vi.hoisted(() => ({ context: null as RequestContext | null }))
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/auth', () => ({ requireRequestContext: async () => auth.context }))
vi.mock('@/i18n/generated', () => ({
  GeneratedText: () => null,
  GeneratedValue: () => null,
  EnumLabel: () => null,
}))
vi.mock('@/i18n/generated.server', () => ({
  getGeneratedTranslations: async () => (key: string) => key,
  getGeneratedValueTranslations: async () => (key: string) => key,
  getEnumLabels: async () => (key: string) => key,
}))
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NOT_FOUND')
  },
  redirect: vi.fn(),
}))
vi.mock('@/lib/audit', () => ({
  recordAudit: vi.fn(),
  recentActivityForEntity: async () => [],
  recordAuditInTransaction: vi.fn(),
}))
import { eq } from 'drizzle-orm'
import { createClient, withTenant } from '@beaconhs/db'
import {
  attachments,
  equipmentInspectionSchedules,
  equipmentItems,
  equipmentReminders,
  orgUnits,
  storageObjectDeletionOutbox,
  tenants,
  tenantUsers,
  users,
} from '@beaconhs/db/schema'
import { bulkSetEquipmentStatus, setEquipmentPhoto } from './_actions'
import {
  completeEquipmentReminder,
  deleteEquipmentReminder,
  deleteEquipmentSchedule,
} from './_maintenance-actions'
import { equipmentRecordSaver } from './_record-edits'
import { transferLocation } from './[id]/_custody-actions'
import { deleteEquipmentFile } from './[id]/_file-actions'
import EquipmentDetailPage from './[id]/page'

const url = process.env.DATABASE_URL,
  adminUrl = process.env.SUPERADMIN_DATABASE_URL
for (const value of [url, adminUrl]) {
  if (!value || !['localhost', '127.0.0.1'].includes(new URL(value).hostname))
    throw new Error('Equipment scope tests require an isolated localhost database')
}
const app = createClient({ url, max: 2 }),
  admin = createClient({ url: adminUrl, max: 2 })
const tenantId = randomUUID(),
  userId = randomUUID(),
  memberId = randomUUID()
const mySite = randomUUID(),
  otherSite = randomUUID()

function signIn(...permissions: string[]) {
  auth.context = {
    tenantId,
    userId,
    membership: { id: memberId, displayName: 'Member' },
    personId: null,
    isSuperAdmin: false,
    permissions: new Set(permissions),
    scopes: [],
    timezone: 'UTC',
    locale: 'en',
    db: (run: Parameters<RequestContext['db']>[0]) => withTenant(app.db, tenantId, run),
  } as unknown as RequestContext
}

beforeAll(async () => {
  await admin.db.insert(tenants).values({ id: tenantId, slug: tenantId, name: 'Equipment scope' })
  await admin.db.insert(users).values({ id: userId, name: 'M', email: `${userId}@example.test` })
  await admin.db.insert(tenantUsers).values({ id: memberId, tenantId, userId })
  await admin.db
    .insert(orgUnits)
    .values([mySite, otherSite].map((id) => ({ id, tenantId, level: 'site' as const, name: id })))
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

let seen = '',
  hidden = ''
beforeEach(async () => {
  seen = randomUUID()
  hidden = randomUUID()
  await admin.db.insert(equipmentItems).values(
    [seen, hidden].map((id) => ({
      id,
      tenantId,
      name: 'Lift',
      assetTag: id,
      qrToken: id,
      currentSiteOrgUnitId: id === seen ? mySite : otherSite,
    })),
  )
})
/** The server action of this name in a rendered tree, as the browser would receive it. */
function action(node: unknown, name: string): ((form: FormData) => Promise<void>) | undefined {
  if (typeof node === 'function') return node.name === name ? (node as never) : undefined
  if (!node || typeof node !== 'object') return undefined
  const children = Array.isArray(node)
    ? node
    : Object.values((node as { props?: object }).props ?? {})
  for (const child of children) {
    const found = action(child, name)
    if (found) return found
  }
  return undefined
}
const form = (values: Record<string, string>) => {
  const data = new FormData()
  for (const [key, value] of Object.entries(values)) data.set(key, value)
  return data
}
const item = async (id: string) =>
  (await admin.db.select().from(equipmentItems).where(eq(equipmentItems.id, id)))[0]!

function signInAtMySite() {
  signIn('equipment.manage', 'equipment.read.site')
  auth.context = { ...auth.context!, scopes: [{ type: 'sites', siteIds: [mySite] }] }
}

/** Each write on one unit; it either throws, or reports a refusal, or leaves the unit alone. */
async function writeAll(id: string) {
  const [schedule] = await admin.db
    .insert(equipmentInspectionSchedules)
    .values({
      tenantId,
      equipmentItemId: id,
      label: 'Yearly',
      intervalValue: 1,
      intervalUnit: 'year',
      nextDueOn: '2030-01-01',
    })
    .returning()
  const reminders = await admin.db
    .insert(equipmentReminders)
    .values(
      ['a', 'b'].map((title) => ({ tenantId, equipmentItemId: id, title, dueOn: '2030-01-01' })),
    )
    .returning()
  const fileId = randomUUID()
  await admin.db.insert(attachments).values({
    id: fileId,
    tenantId,
    kind: 'document',
    r2Key: `t/${tenantId}/${fileId}`,
    contentType: 'application/pdf',
    sizeBytes: 1,
    filename: 'manual.pdf',
    exif: { equipmentId: id },
  })
  const page = await (async () => {
    signIn('equipment.manage', 'equipment.read.all')
    const tree = await EquipmentDetailPage({
      params: Promise.resolve({ id }),
      searchParams: Promise.resolve({ drawer: 'report-missing' }),
    })
    signInAtMySite()
    return tree
  })()
  const attempt = (run: () => Promise<unknown>) => run().catch(() => undefined)
  await attempt(() => bulkSetEquipmentStatus({ equipmentIds: [id], status: 'in_repair' }))
  await attempt(() => setEquipmentPhoto(id, null))
  await attempt(() => completeEquipmentReminder(form({ id: reminders[0]!.id })))
  await attempt(() => deleteEquipmentReminder({ id: reminders[1]!.id, equipmentItemId: id }))
  await attempt(() => deleteEquipmentSchedule({ id: schedule!.id, equipmentItemId: id }))
  await attempt(() =>
    equipmentRecordSaver(auth.context!, id, [{ fieldId: 'name', value: 'Changed', base: 'Lift' }]),
  )
  await attempt(() => deleteEquipmentFile(form({ itemId: id, attachmentId: fileId })))
  await attempt(async () => action(page, 'reportMissing')!(form({ id })))
  await attempt(() => transferLocation(form({ id, siteOrgUnitId: mySite, note: 'moved' })))
  const after = await item(id)
  const left = await admin.db
    .select()
    .from(equipmentReminders)
    .where(eq(equipmentReminders.equipmentItemId, id))
  return {
    status: after.status,
    name: after.name,
    missing: Boolean(after.missingReportedAt),
    site: after.currentSiteOrgUnitId === mySite,
    openReminders: left.filter((row) => !row.completedAt).length,
    schedules: (
      await admin.db
        .select()
        .from(equipmentInspectionSchedules)
        .where(eq(equipmentInspectionSchedules.equipmentItemId, id))
    ).length,
    file: (await admin.db.select().from(attachments).where(eq(attachments.id, fileId))).length,
  }
}

it("keeps every equipment write inside the caller's sites", async () => {
  expect(await writeAll(seen)).toEqual({
    status: 'in_repair',
    name: 'Changed',
    missing: true,
    site: true,
    openReminders: 0,
    schedules: 0,
    file: 0,
  })
  expect(await writeAll(hidden)).toEqual({
    status: 'in_service',
    name: 'Lift',
    missing: false,
    site: false,
    openReminders: 2,
    schedules: 1,
    file: 1,
  })
})
