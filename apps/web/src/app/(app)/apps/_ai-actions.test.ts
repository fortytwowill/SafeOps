import { expect, it, vi } from 'vitest'

const auth = vi.hoisted(() => ({ context: null as unknown }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/auth', () => ({ requireRequestContext: async () => auth.context }))

import { generateAppDraft } from './_ai-actions'

it('creates an app from a prompt only for someone who may create apps', async () => {
  auth.context = { permissions: new Set(['forms.ai.generate']) }
  await expect(generateAppDraft('hi')).rejects.toThrow('forms.template.create')
  auth.context = { permissions: new Set(['forms.ai.generate', 'forms.template.create']) }
  // Too short a prompt: allowed, but refused before any AI call.
  expect(await generateAppDraft('hi')).toMatchObject({ ok: false })
})
