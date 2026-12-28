import { describe, expect, it, vi } from 'vitest'
import { BUILTIN_ROLES } from '@beaconhs/db/schema'
import type { RequestContext } from '@beaconhs/tenant'

vi.mock('@/lib/auth', () => ({ requireRequestContext: vi.fn() }))

import { assertCanManageModule, canManageModule } from './guard'
import { MODULE_ADMIN } from './registry'

function context(permissions: readonly string[]) {
  return { permissions: new Set(permissions), isSuperAdmin: false } as unknown as RequestContext
}

describe('module management permissions', () => {
  it('never uses a read permission to manage a module', () => {
    const readPermission = /\.read(\.(all|site|self))?$/
    const gates = MODULE_ADMIN.flatMap((module) => [
      { page: module.moduleKey, permission: module.permission },
      ...module.sections.map((section) => ({
        page: section.href,
        permission: section.permission ?? module.permission,
      })),
    ])
    expect(gates.filter((gate) => readPermission.test(gate.permission))).toEqual([])
  })

  it('lets an incident viewer read but not manage incidents', () => {
    const viewer = context(['incidents.read.all'])
    expect(canManageModule(viewer, 'incidents')).toBe(false)
    expect(() => assertCanManageModule(viewer, 'incidents')).toThrow('incidents.manage')
  })

  it('lets a role with the manage permission administer incidents', () => {
    expect(canManageModule(context(['incidents.manage']), 'incidents')).toBe(true)
    expect(canManageModule(context(['incidents.*']), 'incidents')).toBe(true)
  })

  it.each([
    ['worker', false],
    ['foreman', false],
    ['safety_manager', true],
    ['tenant_admin', true],
  ])('built-in role %s manages incidents: %s', (role, expected) => {
    expect(canManageModule(context(BUILTIN_ROLES[role]!.permissions), 'incidents')).toBe(expected)
  })

  it.each([
    ['worker', false],
    ['foreman', false],
    ['safety_manager', true],
    ['tenant_admin', true],
  ])('built-in role %s manages corrective actions: %s', (role, expected) => {
    expect(canManageModule(context(BUILTIN_ROLES[role]!.permissions), 'corrective-actions')).toBe(
      expected,
    )
  })
})
