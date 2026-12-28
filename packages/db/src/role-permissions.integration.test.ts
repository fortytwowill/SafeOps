import { randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { afterAll, describe, expect, it } from 'vitest'
import { createClient, type Database } from './client'
import { convergeRolePermissions, listCustomRoles } from './role-permissions'
import { BUILTIN_ROLES, removedDefaultPermissions, roles, tenants } from './schema'

const url = process.env.SUPERADMIN_DATABASE_URL
if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname))
  throw new Error('Role permission tests require an isolated localhost database')
const admin = createClient({ url, max: 1 })
afterAll(() => admin.sql.end())

class Rollback extends Error {}

/** Run against real rows and leave nothing behind. */
async function rolledBack(run: (tx: Database, tenantId: string) => Promise<void>) {
  await admin.db
    .transaction(async (tx) => {
      const tenantId = randomUUID()
      await tx.insert(tenants).values({ id: tenantId, slug: tenantId, name: 'Role convergence' })
      await run(tx as unknown as Database, tenantId)
      throw new Rollback()
    })
    .catch((error) => {
      if (!(error instanceof Rollback)) throw error
    })
}

describe('role permission convergence', () => {
  it('adds a new permission to the built-in roles that define it and never to custom roles', () =>
    rolledBack(async (tx, tenantId) => {
      const without = (key: string) =>
        BUILTIN_ROLES[key]!.permissions.filter((permission) => permission !== 'incidents.manage')
      await tx.insert(roles).values([
        ...['worker', 'foreman', 'safety_manager', 'tenant_admin'].map((key) => ({
          tenantId,
          key,
          name: key,
          isBuiltIn: true,
          permissions: without(key),
        })),
        {
          tenantId,
          key: 'auditor',
          name: 'Auditor',
          permissions: ['incidents.read.all'],
        },
      ])
      const run = tx as unknown as Parameters<typeof convergeRolePermissions>[0]
      await convergeRolePermissions(run)
      await convergeRolePermissions(run)

      const stored = await tx.select().from(roles).where(eq(roles.tenantId, tenantId))
      const holders = stored
        .filter((role) => role.permissions.includes('incidents.manage'))
        .map((role) => role.key)
        .sort()
      expect(holders).toEqual(['safety_manager', 'tenant_admin'])
      expect(stored.find((role) => role.key === 'auditor')!.permissions).toEqual([
        'incidents.read.all',
      ])
    }))

  it('keeps a default permission that an administrator removed from a built-in role', () =>
    rolledBack(async (tx, tenantId) => {
      const worker = { key: 'worker', isBuiltIn: true }
      const defaults = BUILTIN_ROLES.worker!.permissions
      const [removed, addedLater] = defaults
      // The administrator saved the role before `addedLater` became a default.
      const saved = defaults.filter((permission) => permission !== removed)
      await tx.insert(roles).values({
        ...worker,
        tenantId,
        name: 'Worker',
        permissions: saved.filter((permission) => permission !== addedLater),
        removedPermissions: removedDefaultPermissions(worker, saved),
      })
      await convergeRolePermissions(tx as unknown as Parameters<typeof convergeRolePermissions>[0])

      const [stored] = await tx.select().from(roles).where(eq(roles.tenantId, tenantId))
      expect([...stored!.permissions].sort()).toEqual([...saved].sort())
      expect(removedDefaultPermissions({ key: 'worker', isBuiltIn: false }, [])).toEqual([])
    }))

  it('lists only the custom roles that hold one permission without the other', () =>
    rolledBack(async (tx, tenantId) => {
      await tx.insert(roles).values([
        { tenantId, key: 'auditor', name: 'Auditor', permissions: ['incidents.read.all'] },
        {
          tenantId,
          key: 'lead',
          name: 'Lead',
          permissions: ['incidents.read.all', 'incidents.manage'],
        },
        { tenantId, key: 'reader', name: 'Reader', permissions: ['incidents.read.site'] },
        {
          tenantId,
          key: 'safety_manager',
          name: 'Safety Manager',
          isBuiltIn: true,
          permissions: ['incidents.read.all'],
        },
      ])
      const listed = await listCustomRoles(tx as unknown as Parameters<typeof listCustomRoles>[0], {
        holding: 'incidents.read.all',
        lacking: 'incidents.manage',
      })
      expect(listed.filter((role) => role.tenant === tenantId)).toEqual([
        { tenant: tenantId, role: 'auditor', name: 'Auditor', members: 0 },
      ])
    }))
})
