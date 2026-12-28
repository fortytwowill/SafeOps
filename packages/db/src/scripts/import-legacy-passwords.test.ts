import { expect, it } from 'vitest'
import { planImport } from './import-legacy-passwords'

it('gives a legacy password only to an account it certainly belongs to', () => {
  const hash = (name: string) => `$2y$10$${name}`
  const target = (email: string, isSuperAdmin = false) => ({
    id: `id-${email}`,
    email,
    isSuperAdmin,
  })
  const plan = planImport(
    [
      { email: 'one@x.test', password: hash('one') },
      { email: 'same@x.test', password: hash('same') },
      { email: 'same@x.test', password: hash('same') },
      { email: 'two@x.test', password: hash('first') },
      { email: 'two@x.test', password: hash('second') },
      { email: 'root@x.test', password: hash('root') },
      { email: 'plain@x.test', password: '$2 not a hash' },
    ],
    [
      target('one@x.test'),
      target('same@x.test'),
      target('two@x.test'),
      target('root@x.test', true),
      target('plain@x.test'),
    ],
  )
  expect(plan.toInsert).toEqual([
    { userId: 'id-one@x.test', email: 'one@x.test', password: hash('one') },
    { userId: 'id-same@x.test', email: 'same@x.test', password: hash('same') },
  ])
  expect(plan.skipped).toEqual([
    { email: 'two@x.test', reason: 'several legacy passwords' },
    { email: 'root@x.test', reason: 'platform administrator' },
    { email: 'plain@x.test', reason: 'no legacy hash' },
  ])
})
