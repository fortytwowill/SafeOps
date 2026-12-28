import { beforeEach, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ permissions: [] as string[], deleteTag: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/audit', () => ({ recordAudit: vi.fn() }))
vi.mock('@/lib/auth', () => ({
  requireRequestContext: async () => ({
    isSuperAdmin: false,
    permissions: new Set(mocks.permissions),
  }),
}))
vi.mock('./_data', () => ({
  deleteTag: mocks.deleteTag,
  managedTagExists: vi.fn(),
  mergeTags: vi.fn(),
  renameTag: vi.fn(),
  upsertTagMeta: vi.fn(),
}))
import { removeTag } from './_actions'

beforeEach(() => mocks.deleteTag.mockReset().mockResolvedValue(1))

it.each([
  [['journals.assign']],
  [['journals.assign', 'journals.read.site']],
  [['journals.read.all']],
])('refuses to delete a tag everywhere with only %j', async (permissions) => {
  mocks.permissions = permissions
  expect((await removeTag('welding')).ok).toBe(false)
  expect(mocks.deleteTag).not.toHaveBeenCalled()
})

it('deletes a tag for someone who assigns and reads every journal', async () => {
  mocks.permissions = ['journals.assign', 'journals.read.all']
  expect((await removeTag('welding')).ok).toBe(true)
  expect(mocks.deleteTag).toHaveBeenCalledOnce()
})
