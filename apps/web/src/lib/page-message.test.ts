import { expect, it, vi } from 'vitest'
import { pageMessageParam, readPageMessage, signPageMessage } from './page-message'

it('shows only messages this app wrote', () => {
  const text = '“Équipe” is used by 2 people & 1 role.'
  const url = new URL(`https://example.test/?error=${pageMessageParam(text)}`)
  expect(readPageMessage(url.searchParams.get('error'))).toBe(text)

  expect(readPageMessage('Your account is locked. Call 555-0100.')).toBeUndefined()
  expect(readPageMessage(`${signPageMessage(text)} Call 555-0100.`)).toBeUndefined()
  for (const value of [undefined, '', ['a'], 'é'.repeat(43)]) {
    expect(readPageMessage(value)).toBeUndefined()
  }
})

vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', async (original) => ({
  ...(await original<object>()),
  redirect: (path: string) => {
    throw new Error(path)
  },
}))
vi.mock('@/lib/auth', () => ({
  requireRequestContext: async () => ({
    isSuperAdmin: true,
    permissions: new Set(['*']),
    db: async () => {
      throw Object.assign(new Error('duplicate'), {
        code: '23505',
        constraint_name: 'person_groups_tenant_normalized_name_ux',
      })
    },
  }),
}))

it('is what an action puts in the address', async () => {
  const { createGroup } = await import('@/app/(app)/people/_actions/groups')
  const form = new FormData()
  form.set('name', 'Crew')
  const address = await createGroup(form).then(
    () => '',
    (error: Error) => error.message,
  )
  const error = new URL(address, 'https://example.test').searchParams.get('error')
  expect(readPageMessage(error)).toBe('A group with that name already exists.')
})
