import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RequestContext } from '@beaconhs/tenant'
const auth = vi.hoisted(() => ({ context: null as RequestContext | null }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/auth', () => ({ requireRequestContext: async () => auth.context }))
vi.mock('@/lib/invite-email', () => ({ sendMembershipInviteEmail: vi.fn() }))
const session = vi.hoisted(() => ({ token: '' }))
vi.mock('@beaconhs/auth', async (original) => ({
  ...(await original<typeof import('@beaconhs/auth')>()),
  getAuth: () => ({ api: { getSession: async () => ({ session: { token: session.token } }) } }),
}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/headers', () => ({
  headers: async () => new Headers(),
  cookies: async () => ({ set: vi.fn() }),
}))
vi.mock('next/navigation', () => ({
  redirect: (href: string) => {
    throw new Error(decodeURIComponent(href.replaceAll('+', ' ')))
  },
}))
import { and, eq, sql } from 'drizzle-orm'
import { createClient, withTenant } from '@beaconhs/db'
import {
  apiKeys,
  BUILTIN_ROLES,
  people,
  roleAssignments,
  roles,
  sessions,
  tenants,
  tenantUsers,
  userPermissionOverrides,
  users,
  type RoleScope,
} from '@beaconhs/db/schema'
import { createApiKey, updateApiKey } from '@/app/(app)/admin/api-keys/_actions'
import {
  addRoleMembers,
  bulkUpdateRoleAssignments,
  createRole,
  deleteRole,
  duplicateRole,
  removeRoleMember,
  resetRoleDashboardLayout,
  saveRoleDashboardLayout,
  saveRoleDashboardQuickActions,
  updateRoleMemberScope,
  updateRolePermissions,
} from '@/app/(app)/admin/roles/_actions'
import {
  assignRole,
  clearPermissionOverride,
  inviteUser,
  removeAssignment,
  removeMember,
  resendInvite,
  sendMemberPasswordReset,
  setMemberStatus,
  setPermissionOverride,
  setUserPersonLink,
  startImpersonation,
  updateMemberDisplayName,
} from '@/app/(app)/admin/users/_actions'
import { readPageMessage } from './page-message'
import { sendMembershipInviteEmail } from '@/lib/invite-email'
import { actorMayImpersonate } from '@/lib/impersonation'

const SELF = "You can't change your own access."
const CEILING = 'You can only grant permissions and access scopes that you have yourself.'
const SUPER_ADMIN = 'Only a super-admin can change a super-admin account.'
const url = process.env.DATABASE_URL,
  adminUrl = process.env.SUPERADMIN_DATABASE_URL
for (const value of [url, adminUrl]) {
  if (!value || !['localhost', '127.0.0.1'].includes(new URL(value).hostname))
    throw new Error('Access grant tests require an isolated localhost database')
}
const app = createClient({ url, max: 2 }),
  admin = createClient({ url: adminUrl, max: 2 })
const tenantId = randomUUID()
const actor = { user: randomUUID(), member: randomUUID() }
const target = { user: randomUUID(), member: randomUUID() }
const role = { reader: randomUUID(), powerful: randomUUID(), tenantAdmin: randomUUID() }
const DELEGATE = [
  'admin.users.manage',
  'admin.roles.manage',
  'admin.api-keys.manage',
  'documents.read',
]

function signIn(
  permissions: string[],
  impersonating = false,
  scopes: RoleScope[] = [{ type: 'tenant' }],
) {
  auth.context = {
    tenantId,
    userId: actor.user,
    membership: { id: actor.member, displayName: 'Actor' },
    personId: null,
    isSuperAdmin: false,
    permissions: new Set(permissions),
    scopes,
    timezone: 'America/Toronto',
    locale: 'en',
    defaultLocale: 'en',
    enabledLocales: ['en'],
    localeOverride: null,
    impersonation: impersonating
      ? {
          actor: { userId: target.user, name: 'Real', email: 'real@example.test' },
          tenantId,
          expiresAt: new Date(Date.now() + 60_000),
        }
      : null,
    db: (run) => withTenant(app.db, tenantId, run),
  }
}
function form(values: Record<string, string | string[]>) {
  const data = new FormData()
  for (const [key, value] of Object.entries(values))
    for (const entry of [value].flat()) data.append(key, entry)
  return data
}
const everyone = JSON.stringify({ type: 'tenant' })
const rolesOf = async (tenantUserId: string) =>
  (
    await admin.db
      .select()
      .from(roleAssignments)
      .where(eq(roleAssignments.tenantUserId, tenantUserId))
  ).map((row) => row.roleId)
const overridesOf = async (tenantUserId: string) =>
  (
    await admin.db
      .select()
      .from(userPermissionOverrides)
      .where(eq(userPermissionOverrides.tenantUserId, tenantUserId))
  ).map((row) => `${row.effect} ${row.permission}`)
const permissionsOf = async (id: string) =>
  (await admin.db.select().from(roles).where(eq(roles.id, id)))[0]!.permissions

beforeAll(async () => {
  await admin.db.insert(tenants).values({ id: tenantId, slug: tenantId, name: 'Grants' })
  for (const person of [actor, target]) {
    await admin.db
      .insert(users)
      .values({ id: person.user, name: 'Person', email: `${person.user}@example.test` })
    await admin.db
      .insert(tenantUsers)
      .values({ id: person.member, tenantId, userId: person.user, status: 'active' })
  }
})
beforeEach(async () => {
  await admin.db.delete(apiKeys).where(eq(apiKeys.tenantId, tenantId))
  await admin.db.delete(roles).where(eq(roles.tenantId, tenantId))
  await admin.db
    .delete(userPermissionOverrides)
    .where(eq(userPermissionOverrides.tenantId, tenantId))
  await admin.db.insert(roles).values([
    { id: role.reader, tenantId, key: 'reader', name: 'Reader', permissions: ['documents.read'] },
    {
      id: role.powerful,
      tenantId,
      key: 'powerful',
      name: 'Powerful',
      permissions: ['documents.read', 'admin.settings.manage'],
    },
    {
      id: role.tenantAdmin,
      tenantId,
      key: 'tenant_admin',
      name: 'Tenant Admin',
      isBuiltIn: true,
      permissions: BUILTIN_ROLES.tenant_admin!.permissions,
    },
  ])
  signIn(DELEGATE)
})
afterAll(async () => {
  try {
    await admin.db.delete(tenants).where(eq(tenants.id, tenantId))
    for (const person of [actor, target])
      await admin.db.delete(users).where(eq(users.id, person.user))
  } finally {
    await app.sql.end()
    await admin.sql.end()
  }
})

describe('your own access', () => {
  it('cannot be changed through a role', async () => {
    await expect(
      assignRole(form({ membershipId: actor.member, roleId: role.reader, scope: everyone })),
    ).rejects.toThrow(SELF)
    expect(await rolesOf(actor.member)).toEqual([])
  })

  it('cannot be changed through a permission override', async () => {
    await expect(
      setPermissionOverride(
        form({ membershipId: actor.member, permission: 'documents.read', effect: 'grant' }),
      ),
    ).rejects.toThrow(SELF)
    await admin.db.insert(userPermissionOverrides).values({
      tenantId,
      tenantUserId: actor.member,
      permission: 'documents.manage',
      effect: 'deny',
    })
    await expect(
      clearPermissionOverride(form({ membershipId: actor.member, permission: 'documents.manage' })),
    ).rejects.toThrow(SELF)
    expect(await overridesOf(actor.member)).toEqual(['deny documents.manage'])
  })

  it('cannot be changed through a person link', async () => {
    const personId = randomUUID()
    await admin.db
      .insert(people)
      .values({ id: personId, tenantId, firstName: 'Unlinked', lastName: 'Person' })
    const linkedUser = async () =>
      (await admin.db.select().from(people).where(eq(people.id, personId)))[0]!.userId
    await expect(setUserPersonLink(form({ membershipId: actor.member, personId }))).rejects.toThrow(
      SELF,
    )
    expect(await linkedUser()).toBeNull()

    await expect(
      setUserPersonLink(form({ membershipId: target.member, personId })),
    ).rejects.toThrow('Linked the person record.')
    expect(await linkedUser()).toBe(target.user)
  })

  it('cannot be changed by a tenant admin either', async () => {
    signIn(BUILTIN_ROLES.tenant_admin!.permissions)
    await expect(
      assignRole(form({ membershipId: actor.member, roleId: role.reader, scope: everyone })),
    ).rejects.toThrow(SELF)
  })
})

describe('granting access to another member', () => {
  it('assigns a role only when its permissions are within your own', async () => {
    await assignRole(form({ membershipId: target.member, roleId: role.reader, scope: everyone }))
    expect(await rolesOf(target.member)).toEqual([role.reader])
    await expect(
      assignRole(form({ membershipId: target.member, roleId: role.powerful, scope: everyone })),
    ).rejects.toThrow(CEILING)
    expect(await rolesOf(target.member)).toEqual([role.reader])
  })

  it('grants a permission only when you have it, and can always deny one', async () => {
    const set = (permission: string, effect: string) =>
      setPermissionOverride(form({ membershipId: target.member, permission, effect }))
    await set('documents.read', 'grant')
    await expect(set('admin.settings.manage', 'grant')).rejects.toThrow(CEILING)
    await set('incidents.close', 'deny')
    expect((await overridesOf(target.member)).sort()).toEqual([
      'deny incidents.close',
      'grant documents.read',
    ])
  })

  it('lifts a denied permission only when you have it', async () => {
    await admin.db.insert(userPermissionOverrides).values(
      (['admin.settings.manage', 'documents.read'] as const).map((permission) => ({
        tenantId,
        tenantUserId: target.member,
        permission,
        effect: 'deny' as const,
      })),
    )
    const clear = (permission: string) =>
      clearPermissionOverride(form({ membershipId: target.member, permission }))
    await expect(clear('admin.settings.manage')).rejects.toThrow(CEILING)
    await clear('documents.read')
    expect(await overridesOf(target.member)).toEqual(['deny admin.settings.manage'])
  })

  it('invites with a role only within your own permissions', async () => {
    const email = `${randomUUID()}@example.test`
    await expect(
      inviteUser(form({ email, roleId: role.powerful, scope: everyone })),
    ).rejects.toThrow(CEILING)
    expect(await admin.db.select().from(users).where(eq(users.email, email))).toEqual([])
  })

  it('leaves the membership of a super-admin to super-admins', async () => {
    const setSuperAdmin = (isSuperAdmin: boolean) =>
      admin.db.update(users).set({ isSuperAdmin }).where(eq(users.id, target.user))
    const membershipId = target.member
    await admin.db.insert(roleAssignments).values({
      tenantId,
      tenantUserId: membershipId,
      roleId: role.reader,
      scope: { type: 'self' },
    })
    const permission = 'documents.read'
    await admin.db
      .insert(userPermissionOverrides)
      .values({ tenantId, tenantUserId: membershipId, permission, effect: 'deny' })
    const [assignment] = await admin.db
      .select()
      .from(roleAssignments)
      .where(eq(roleAssignments.tenantUserId, membershipId))
    await setSuperAdmin(true)
    try {
      for (const change of [
        () => updateMemberDisplayName(form({ membershipId, displayName: 'Renamed' })),
        () => assignRole(form({ membershipId, roleId: role.reader, scope: everyone })),
        () => setPermissionOverride(form({ membershipId, permission, effect: 'grant' })),
        () => clearPermissionOverride(form({ membershipId, permission })),
      ])
        await expect(change()).rejects.toThrow(SUPER_ADMIN)
      await expect(
        removeAssignment(form({ membershipId, assignmentId: assignment!.id })),
      ).rejects.toThrow(SUPER_ADMIN)
      expect(await rolesOf(membershipId)).toEqual([role.reader])
      expect(await overridesOf(membershipId)).toEqual([`deny ${permission}`])
      const [member] = await admin.db
        .select()
        .from(tenantUsers)
        .where(eq(tenantUsers.id, membershipId))
      expect(member!.displayName).toBeNull()
    } finally {
      await setSuperAdmin(false)
    }
  })

  it('leaves inviting a super-admin account to super-admins', async () => {
    const superAdmin = { id: randomUUID(), email: `${randomUUID()}@example.test` }
    await admin.db.insert(users).values({ ...superAdmin, name: 'Platform', isSuperAdmin: true })
    const memberships = () =>
      admin.db.select().from(tenantUsers).where(eq(tenantUsers.userId, superAdmin.id))
    try {
      vi.mocked(sendMembershipInviteEmail).mockClear()
      await expect(inviteUser(form({ email: superAdmin.email }))).rejects.toThrow(SUPER_ADMIN)
      expect(await memberships()).toEqual([])
      expect(sendMembershipInviteEmail).not.toHaveBeenCalled()

      auth.context!.isSuperAdmin = true
      await expect(inviteUser(form({ email: superAdmin.email }))).rejects.toThrow('/admin/users/')
      expect(await memberships()).toMatchObject([{ tenantId, status: 'invited' }])
      expect(sendMembershipInviteEmail).toHaveBeenCalledOnce()
    } finally {
      await admin.db.delete(users).where(eq(users.id, superAdmin.id))
    }
  })

  it('applies the same limit to the role member tools', async () => {
    const members = { membershipIds: target.member, scope: everyone }
    await expect(addRoleMembers(form({ roleId: role.powerful, ...members }))).rejects.toThrow(
      CEILING,
    )
    for (const operation of ['add', 'replace'])
      await expect(
        bulkUpdateRoleAssignments(form({ operation, roleId: role.powerful, ...members })),
      ).rejects.toThrow(CEILING)
    expect(await rolesOf(target.member)).toEqual([])
    await addRoleMembers(form({ roleId: role.reader, ...members }))
    expect(await rolesOf(target.member)).toEqual([role.reader])

    const [assignment] = await admin.db
      .insert(roleAssignments)
      .values({
        tenantId,
        tenantUserId: target.member,
        roleId: role.powerful,
        scope: { type: 'self' },
      })
      .returning()
    await expect(
      updateRoleMemberScope(
        form({ roleId: role.powerful, assignmentId: assignment!.id, scope: everyone }),
      ),
    ).rejects.toThrow(CEILING)
  })
})

describe('the data scope of a grant', () => {
  const site = randomUUID()
  const scoped = (scope: RoleScope) => JSON.stringify(scope)
  const narrow = () => signIn(DELEGATE, false, [{ type: 'sites', siteIds: [site] }])

  it('stays within your own scopes in every tool that gives a role', async () => {
    narrow()
    const member = { membershipId: target.member, roleId: role.reader }
    const members = { membershipIds: target.member, roleId: role.reader }
    const email = `${randomUUID()}@example.test`
    for (const scope of [
      { type: 'tenant' },
      { type: 'sites', siteIds: [site, randomUUID()] },
      { type: 'people', personIds: [randomUUID()] },
      { type: 'crews', crewIds: [randomUUID()] },
      { type: 'team', departmentIds: [], groupIds: [randomUUID()] },
    ] satisfies RoleScope[]) {
      const wide = scoped(scope)
      await expect(assignRole(form({ ...member, scope: wide }))).rejects.toThrow(CEILING)
      await expect(addRoleMembers(form({ ...members, scope: wide }))).rejects.toThrow(CEILING)
      await expect(
        bulkUpdateRoleAssignments(form({ operation: 'add', ...members, scope: wide })),
      ).rejects.toThrow(CEILING)
      await expect(inviteUser(form({ email, roleId: role.reader, scope: wide }))).rejects.toThrow(
        CEILING,
      )
    }
    expect(await rolesOf(target.member)).toEqual([])

    await assignRole(form({ ...member, scope: scoped({ type: 'sites', siteIds: [site] }) }))
    const [assignment] = await admin.db
      .select()
      .from(roleAssignments)
      .where(eq(roleAssignments.tenantUserId, target.member))
    expect(assignment!.scope).toEqual({ type: 'sites', siteIds: [site] })
    await expect(
      updateRoleMemberScope(
        form({ roleId: role.reader, assignmentId: assignment!.id, scope: everyone }),
      ),
    ).rejects.toThrow(CEILING)
    await assignRole(form({ ...member, scope: scoped({ type: 'self' }) }))
  })

  it('also limits reactivating and viewing as a member', async () => {
    const hold = (roleId: string, scope: RoleScope) =>
      admin.db
        .insert(roleAssignments)
        .values({ tenantId, tenantUserId: target.member, roleId, scope })
    const setStatus = (status: 'active' | 'suspended') =>
      admin.db.update(tenantUsers).set({ status }).where(eq(tenantUsers.id, target.member))
    const reactivate = () =>
      setMemberStatus(form({ membershipId: target.member, status: 'active' }))
    const viewAs = () => startImpersonation(form({ membershipId: target.member }))
    const VIEW_AS = 'You can only view as a member whose access is within your own.'
    try {
      for (const [roleId, scope] of [
        [role.powerful, { type: 'self' }],
        [role.reader, { type: 'tenant' }],
      ] as const) {
        await admin.db.delete(roleAssignments).where(eq(roleAssignments.tenantId, tenantId))
        await hold(roleId, scope)
        signIn([...DELEGATE, 'admin.users.impersonate'], false, [{ type: 'self' }])
        await expect(viewAs()).rejects.toThrow(VIEW_AS)
        await setStatus('suspended')
        await expect(reactivate()).rejects.toThrow(CEILING)
        await setStatus('active')
      }
    } finally {
      await setStatus('active')
    }
  })

  it('ends a running view when the member gains more than the actor has', async () => {
    const [support] = await admin.db
      .insert(roles)
      .values({
        tenantId,
        key: 'support',
        name: 'Support',
        permissions: ['admin.users.impersonate', 'documents.read'],
      })
      .returning()
    await admin.db.insert(roleAssignments).values({
      tenantId,
      tenantUserId: actor.member,
      roleId: support!.id,
      scope: { type: 'self' },
    })
    const may = (permissions: string[], scopes: RoleScope[]) =>
      actorMayImpersonate(admin.db, { id: actor.user, isSuperAdmin: false }, tenantId, {
        permissions: new Set(permissions),
        scopes,
      })
    expect(await may(['documents.read'], [{ type: 'self' }])).toBe(true)
    expect(await may(['documents.manage'], [{ type: 'self' }])).toBe(false)
    expect(await may(['documents.read'], [{ type: 'tenant' }])).toBe(false)
  })
})

describe('editing roles', () => {
  it('adds only permissions you have and keeps the ones already there', async () => {
    const save = (permissions: string[]) =>
      updateRolePermissions(form({ id: role.powerful, permissions }))
    await expect(
      save(['documents.read', 'admin.settings.manage', 'admin.users.impersonate']),
    ).rejects.toThrow(CEILING)
    await save(['admin.settings.manage', 'admin.roles.manage'])
    expect(await permissionsOf(role.powerful)).toEqual([
      'admin.settings.manage',
      'admin.roles.manage',
    ])
    await save(['admin.roles.manage'])
    expect(await permissionsOf(role.powerful)).toEqual(['admin.roles.manage'])
  })

  it('creates and duplicates roles only within your own permissions', async () => {
    await expect(
      createRole(form({ name: 'Too much', permissions: 'admin.settings.manage' })),
    ).rejects.toThrow(CEILING)
    await expect(duplicateRole(form({ id: role.powerful }))).rejects.toThrow(CEILING)
    await expect(createRole(form({ name: 'Fine', permissions: 'documents.read' }))).rejects.toThrow(
      '/admin/roles/',
    )
    const stored = await admin.db.select().from(roles).where(eq(roles.tenantId, tenantId))
    expect(stored.map((row) => row.name).sort()).toEqual([
      'Fine',
      'Powerful',
      'Reader',
      'Tenant Admin',
    ])
  })

  it('gives a new role a key that no deleted role had', async () => {
    const keyOf = async (name: string) =>
      (await admin.db.select().from(roles).where(eq(roles.name, name)))[0]!
    const create = () => createRole(form({ name: 'Rigging crew' })).catch(() => {})
    await create()
    const first = await keyOf('Rigging crew')
    await deleteRole(form({ id: first.id })).catch(() => {})
    await create()
    const second = await keyOf('Rigging crew')
    expect(second.id).not.toBe(first.id)
    expect(second.key).not.toBe(first.key)
    expect(second.key).toMatch(/^rigging_crew_/)
  })

  it('does not bring back a permission another administrator is removing', async () => {
    let save: Promise<unknown> | undefined
    await admin.db.transaction(async (tx) => {
      await tx
        .update(roles)
        .set({ permissions: ['documents.read'] })
        .where(eq(roles.id, role.powerful))
      save = updateRolePermissions(
        form({ id: role.powerful, permissions: ['documents.read', 'admin.settings.manage'] }),
      ).catch((error: Error) => error.message)
      // Until the save waits for this transaction.
      await vi.waitFor(async () => {
        const waiting = await admin.db.execute(
          sql`select 1 from pg_locks where not granted and pid <> pg_backend_pid()`,
        )
        expect(waiting.length).toBeGreaterThan(0)
      })
    })
    expect(await save).toContain(CEILING)
    expect(await permissionsOf(role.powerful)).toEqual(['documents.read'])
  })

  it('is refused while viewing as another user', async () => {
    signIn(DELEGATE, true)
    await expect(
      updateRolePermissions(form({ id: role.reader, permissions: 'documents.read' })),
    ).rejects.toThrow('blocked while impersonating')
    await expect(createRole(form({ name: 'Nope', permissions: 'documents.read' }))).rejects.toThrow(
      'blocked while impersonating',
    )
  })

  it('may not change the default dashboard of a role', async () => {
    signIn(DELEGATE, true)
    const roleId = role.reader
    for (const change of [
      () => saveRoleDashboardLayout({ roleId, widgets: [] }),
      () => saveRoleDashboardQuickActions({ roleId, quickActions: [] }),
      () => resetRoleDashboardLayout({ roleId }),
    ])
      await expect(change()).rejects.toThrow('blocked while impersonating')
  })
})

describe('tenant admins', () => {
  it('may grant any permission, even one denied to themselves', async () => {
    await admin.db.insert(roleAssignments).values({
      tenantId,
      tenantUserId: actor.member,
      roleId: role.tenantAdmin,
      scope: { type: 'tenant' },
    })
    signIn(DELEGATE)
    await assignRole(form({ membershipId: target.member, roleId: role.powerful, scope: everyone }))
    expect(await rolesOf(target.member)).toEqual([role.powerful])
  })

  it('are recognised only by the built-in role', async () => {
    await admin.db
      .update(roles)
      .set({ isBuiltIn: false, permissions: DELEGATE })
      .where(eq(roles.id, role.tenantAdmin))
    await admin.db.insert(roleAssignments).values({
      tenantId,
      tenantUserId: actor.member,
      roleId: role.tenantAdmin,
      scope: { type: 'tenant' },
    })
    await expect(
      assignRole(form({ membershipId: target.member, roleId: role.powerful, scope: everyone })),
    ).rejects.toThrow(CEILING)
  })
})

describe('API keys', () => {
  it('carry only permissions their creator has', async () => {
    const key = (permissions: string[], id?: string) =>
      form({ name: 'Key', permissions, ...(id ? { id } : {}) })
    await expect(createApiKey(key(['admin.settings.manage']))).rejects.toThrow(CEILING)
    await createApiKey(key(['documents.read']))
    const [created] = await admin.db
      .select()
      .from(apiKeys)
      .where(and(eq(apiKeys.tenantId, tenantId), eq(apiKeys.name, 'Key')))
    await expect(
      updateApiKey(key(['documents.read', 'admin.settings.manage'], created!.id)),
    ).rejects.toThrow(CEILING)
  })
})

describe('an API key stronger than its editor', () => {
  it('can be renamed or cut back, but not given a longer life or another app', async () => {
    const insertKey = async (expiresAt: Date | null) => {
      const [key] = await admin.db
        .insert(apiKeys)
        .values({
          tenantId,
          name: 'Strong',
          keyHash: randomUUID(),
          prefix: 'bhs_live_xxx',
          permissions: ['admin.settings.manage'],
          expiresAt,
          createdBy: actor.user,
        })
        .returning()
      return key!.id
    }
    const day = (date: Date) => date.toISOString().slice(0, 10)
    const soon = new Date(Date.now() + 5 * 86_400_000)
    const later = new Date(Date.now() + 90 * 86_400_000)
    const id = await insertKey(soon)
    const update = (values: Record<string, string>) =>
      updateApiKey(form({ id, name: 'Strong', permissions: 'admin.settings.manage', ...values }))
    await expect(update({ expiresAt: day(later) })).rejects.toThrow(CEILING)
    await expect(update({ expiresAt: '' })).rejects.toThrow(CEILING)

    const expiring = await insertKey(later)
    await updateApiKey(
      form({
        id: expiring,
        name: 'Shorter',
        permissions: 'admin.settings.manage',
        expiresAt: day(soon),
      }),
    )
    const [shorter] = await admin.db.select().from(apiKeys).where(eq(apiKeys.id, expiring))
    expect(shorter).toMatchObject({ name: 'Shorter' })
  })
})

// These lock the membership beside the global account row, which the app role cannot lock,
// or write the session table, which it cannot reach at all.
describe('membership actions that lock rows or touch sessions', () => {
  const memberStatus = async () =>
    (await admin.db.select().from(tenantUsers).where(eq(tenantUsers.id, target.member)))[0]!.status

  it('removes a role member', async () => {
    const [assignment] = await admin.db
      .insert(roleAssignments)
      .values({
        tenantId,
        tenantUserId: target.member,
        roleId: role.reader,
        scope: { type: 'self' },
      })
      .returning()
    await removeRoleMember(form({ roleId: role.reader, assignmentId: assignment!.id }))
    expect(await rolesOf(target.member)).toEqual([])
  })

  it('starts viewing as a member', async () => {
    session.token = randomUUID()
    await admin.db.insert(sessions).values({
      id: randomUUID(),
      userId: actor.user,
      token: session.token,
      expiresAt: new Date(Date.now() + 60_000),
    })
    signIn(['admin.users.impersonate'])
    await expect(startImpersonation(form({ membershipId: target.member }))).rejects.toThrow(
      '/dashboard',
    )
    const [row] = await admin.db.select().from(sessions).where(eq(sessions.token, session.token))
    expect(row!.impersonatingUserId).toBe(target.user)
    await admin.db.delete(sessions).where(eq(sessions.token, session.token))
  })

  it('mails one address five links an hour, whichever action sends them', async () => {
    vi.mocked(sendMembershipInviteEmail).mockClear()
    const email = `${randomUUID()}@example.test`
    const LIMIT = 'Several emails were sent to this address in the last hour.'
    await expect(inviteUser(form({ email }))).rejects.toThrow('/admin/users/')
    const [invited] = await admin.db
      .select({ id: tenantUsers.id, invitedAt: tenantUsers.invitedAt })
      .from(tenantUsers)
      .innerJoin(users, eq(users.id, tenantUsers.userId))
      .where(eq(users.email, email))
    const membershipId = invited!.id
    const invitedAt = async () =>
      (await admin.db.select().from(tenantUsers).where(eq(tenantUsers.id, membershipId)))[0]!
        .invitedAt
    for (let i = 0; i < 4; i++)
      await expect(resendInvite(form({ membershipId }))).rejects.toThrow('Invitation email queued')
    const newest = await invitedAt()
    await expect(resendInvite(form({ membershipId }))).rejects.toThrow(LIMIT)
    // The link already in the inbox keeps working.
    expect(await invitedAt()).toEqual(newest)
    const refused = await inviteUser(form({ email })).catch((error: Error) => error.message)
    // The invite page shows only a message this app signed.
    expect(readPageMessage(String(refused).split('?error=')[1])).toContain(LIMIT)
    await admin.db
      .update(tenantUsers)
      .set({ status: 'active' })
      .where(eq(tenantUsers.id, membershipId))
    await expect(sendMemberPasswordReset(form({ membershipId }))).rejects.toThrow(LIMIT)
    expect(sendMembershipInviteEmail).toHaveBeenCalledTimes(5)
    await admin.db.delete(users).where(eq(users.email, email))
  })

  it('suspends, reactivates, resends to and removes a member', async () => {
    await setMemberStatus(form({ membershipId: target.member, status: 'suspended' }))
    expect(await memberStatus()).toBe('suspended')
    await setMemberStatus(form({ membershipId: target.member, status: 'active' }))
    expect(await memberStatus()).toBe('active')
    await admin.db
      .update(tenantUsers)
      .set({ status: 'invited', invitedAt: new Date() })
      .where(eq(tenantUsers.id, target.member))
    await resendInvite(form({ membershipId: target.member })).catch((error: Error) => {
      expect(error.message).not.toContain('error=')
    })
    expect(sendMembershipInviteEmail).toHaveBeenCalled()
    await removeMember(form({ membershipId: target.member })).catch((error: Error) => {
      expect(error.message).not.toContain('error=')
    })
    const [removed] = await admin.db
      .select()
      .from(tenantUsers)
      .where(eq(tenantUsers.id, target.member))
    expect(removed!.removedAt).not.toBeNull()
  })
})
