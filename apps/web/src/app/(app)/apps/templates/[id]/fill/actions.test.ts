import { expect, it, vi } from 'vitest'

const draft = vi.hoisted(() => vi.fn())
vi.mock('server-only', () => ({}))
vi.mock('@/lib/auth', () => ({
  requireRequestContext: async () => ({ permissions: new Set(['forms.ai.generate']) }),
}))
vi.mock('@/lib/ai-config', () => ({ getTenantAiConfig: async () => ({}) }))
vi.mock('@/app/(app)/apps/_lib/draft-persistence', async (original) => ({
  ...(await original<object>()),
  canFillTemplate: async () => true,
}))
vi.mock('@/app/(app)/apps/_lib/sketch-draft', () => ({ generateSketchDraft: draft }))

import { draftSketchDiagram } from './actions'

it('sends the AI short symbol names only', async () => {
  await draftSketchDiagram({
    templateId: 't',
    description: 'A crane beside a trench',
    symbolNames: ['Crane', 'x'.repeat(100_000)],
  })
  expect(draft.mock.calls[0]![1].symbolNames).toEqual(['Crane', 'x'.repeat(80)])
})
