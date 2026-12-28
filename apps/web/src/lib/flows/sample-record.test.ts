import { expect, it, vi } from 'vitest'
import type { RequestContext } from '@beaconhs/tenant'

vi.mock('server-only', () => ({}))
const access = vi.hoisted(() => ({ template: true }))
vi.mock('@/app/(app)/apps/_lib/access', () => ({
  canAccessTemplateById: async () => access.template,
}))

import { findSampleSubjectId } from './sample-record'

const context = (permissions: string[]) =>
  ({
    tenantId: 't',
    isSuperAdmin: false,
    permissions: new Set(['admin.settings.manage', ...permissions]),
    db: async () => [{ id: 'newest' }],
  }) as unknown as RequestContext

it.each([
  ['incidents', 'incidents.read.all', 'incidents.read.self'],
  ['journals', 'journals.read.all', 'journals.read.site'],
  ['hazid', 'hazid.read.all', 'hazid.read.site'],
  ['corrective-actions', 'ca.read.all', 'ca.read.self'],
  ['inspections', 'inspections.read.all', 'inspections.read.site'],
  ['training', 'training.read.all', 'training.read.self'],
  ['equipment', 'equipment.read.all', 'equipment.read.site'],
  ['vehicle-log', 'equipment.manage', 'equipment.read.all'],
  ['documents', 'documents.manage', 'documents.read'],
])('samples %s only for a member who may read all of it', async (key, enough, tooLittle) => {
  expect(await findSampleSubjectId(context([]), 'module', key)).toBeNull()
  expect(await findSampleSubjectId(context([tooLittle]), 'module', key)).toBeNull()
  expect(await findSampleSubjectId(context([enough]), 'module', key)).toBe('newest')
})

it('samples app responses only within the read tier and audience of the app', async () => {
  const sample = (permissions: string[]) =>
    findSampleSubjectId(context(permissions), 'form_template', 'app')
  expect(await sample(['forms.response.read.site'])).toBeNull()
  expect(await sample(['forms.response.read.all'])).toBe('newest')
  access.template = false
  expect(await sample(['forms.response.read.all'])).toBeNull()
})
