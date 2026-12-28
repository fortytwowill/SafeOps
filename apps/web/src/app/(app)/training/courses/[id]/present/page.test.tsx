import { expect, it, vi } from 'vitest'

const id = '11111111-1111-4111-8111-111111111111'
vi.mock('@/i18n/generated.server', () => ({ getGeneratedTranslations: vi.fn() }))
vi.mock('@/lib/auth', () => ({
  requireRequestContext: async () => ({
    isSuperAdmin: false,
    permissions: new Set(['training.class.manage']),
    db: async (run: (tx: unknown) => unknown) => run({}),
  }),
}))
vi.mock('../../../_editor/prose', () => ({ lessonProseCss: () => '' }))
vi.mock('../_lib/presentation', () => ({
  loadCoursePresentation: async () => ({ course: { id: 'c', name: 'Course' } }),
}))
vi.mock('./_client', () => ({ ClassPresentClient: () => null }))
import CoursePresentPage from './page'

async function backHref(from: string) {
  const page = await CoursePresentPage({
    params: Promise.resolve({ id }),
    searchParams: Promise.resolve({ from }),
  })
  return JSON.parse(JSON.stringify(page)).props.children[1].props.backHref as string
}

it('returns to a page of this app only', async () => {
  expect(await backHref('/training/classes/1?tab=roster')).toBe('/training/classes/1?tab=roster')
  for (const from of [
    '/\\evil.example',
    '/\t/evil.example',
    '//evil.example',
    'https://evil.example',
  ])
    expect(await backHref(from)).toBe(`/training/courses/${id}`)
})
