import { beforeEach, describe, expect, it, vi } from 'vitest'

const db = vi.hoisted(() => vi.fn())
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/auth', () => ({
  requireRequestContext: async () => ({ tenantId: 't', userId: 'u', locale: 'en', db }),
}))
vi.mock('@/lib/module-admin/guard', () => ({ assertCanManageModule: vi.fn() }))
vi.mock('@/lib/audit', () => ({ recordAudit: vi.fn(), recordAuditInTransaction: vi.fn() }))

import { createTaskLibrary } from '@/app/(app)/hazard-assessments/_actions'
import {
  saveLessonRich,
  updateCourseSettings,
} from '@/app/(app)/training/courses/[id]/studio/_actions'
import { saveContentItemRich } from '@/app/(app)/training/library/_actions'

const ID = '00000000-0000-4000-8000-000000000001'

function form(values: Record<string, string>): FormData {
  const data = new FormData()
  for (const [name, value] of Object.entries(values)) data.set(name, value)
  return data
}

// Saving it instead would replace the record's text with escaped source code.
describe('rich text that is too costly to parse', () => {
  const course = { name: 'Course', deliveryType: 'online' }
  const saves: [string, (html: string) => Promise<unknown>][] = [
    ['a library item', (html) => saveContentItemRich(ID, html)],
    ['a lesson', (html) => saveLessonRich(ID, ID, html)],
    [
      'a course description',
      (html) => updateCourseSettings(ID, form({ ...course, description: html })),
    ],
    [
      'course instructions',
      (html) => updateCourseSettings(ID, form({ ...course, instructions: html })),
    ],
    ['hazard controls', (html) => createTaskLibrary(form({ name: 'Task', controls: html }))],
  ]
  beforeEach(() => {
    db.mockReset().mockRejectedValue(new Error('reached the database'))
  })

  it.each(saves)('is refused in %s before anything is written', async (_name, save) => {
    await expect(save('<b>x'.repeat(5_000))).rejects.toThrow('Content too large')
    expect(db).not.toHaveBeenCalled()
    await expect(save('<p>Fine</p>')).rejects.toThrow('reached the database')
  })
})
