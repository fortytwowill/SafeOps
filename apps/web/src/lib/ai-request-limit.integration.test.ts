import { randomUUID } from 'node:crypto'
import { beforeEach, expect, it, vi } from 'vitest'
import type { RequestContext } from '@beaconhs/tenant'

const mocks = vi.hoisted(() => ({
  ctx: null as unknown,
  analyse: vi.fn(),
  write: vi.fn(),
  describe: vi.fn(),
  generate: vi.fn(),
}))
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/auth', () => ({ requireRequestContext: async () => mocks.ctx }))
vi.mock('@/lib/audit', () => ({ recordAudit: vi.fn(), recordAuditInTransaction: vi.fn() }))
vi.mock('@/lib/ai-config', () => ({ getTenantAiConfig: async () => ({}) }))
vi.mock('@beaconhs/ai', async (original) => ({
  ...(await original<object>()),
  analyseDataset: mocks.analyse,
  streamWritingAssist: mocks.write,
  describePhoto: mocks.describe,
}))
vi.mock('@/lib/analytics-access', () => ({
  runAuthorizedBhql: async () => ({ shape: 'flat', columns: [], rows: [{}] }),
}))
vi.mock('@/app/(app)/insights/cards/_lib/ai-card', () => ({
  generateBhqlFromPrompt: mocks.generate,
}))
vi.mock('@/app/(app)/insights/cards/_data', () => ({
  loadCard: async () => ({ kind: 'ai', query: {}, config: { kind: 'ai', prompt: 'Summarise' } }),
}))

import { runInsightAiCard } from '@/app/(app)/insights/_ai-actions'
import { generateCard } from '@/app/(app)/insights/cards/_actions'
import { describeJournalPhoto } from '@/app/(app)/journals/_actions'
import { POST } from '@/app/(app)/journals/ai/route'
import { aiRequestRefusal } from './ai-request-limit'

if (!['localhost', '127.0.0.1'].includes(new URL(process.env.REDIS_URL ?? '').hostname)) {
  throw new Error('AI limit tests require a localhost Redis')
}

beforeEach(async () => {
  const ctx = {
    tenantId: randomUUID(),
    userId: randomUUID(),
    isSuperAdmin: true,
    permissions: new Set(['*']),
    scopes: [],
    locale: 'en',
    db: async () => ({ id: 'p', entryId: randomUUID(), kind: 'image', sizeBytes: 1 }),
  } as unknown as RequestContext
  mocks.ctx = ctx
  // Two windows' worth, so a minute that ends during the test cannot hide the limit.
  for (let n = 0; n < 80; n += 1) await aiRequestRefusal(ctx)
  expect(await aiRequestRefusal(ctx)).toContain('Too many AI requests')
  expect(await aiRequestRefusal({ ...ctx, userId: randomUUID() })).toBeNull()
})

it('refuses every one-click model call once a person has used the budget', async () => {
  const refused = { ok: false, error: expect.stringContaining('Too many AI requests') }
  expect(await runInsightAiCard(randomUUID())).toEqual(refused)
  expect(await generateCard('incidents by month')).toEqual(refused)
  expect(await describeJournalPhoto(randomUUID())).toEqual(refused)
  const response = await POST(
    new Request('https://example.test/journals/ai', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ mode: 'fix', text: 'Some text' }),
    }),
  )
  expect(response.status).toBe(429)
  for (const call of [mocks.analyse, mocks.generate, mocks.describe, mocks.write]) {
    expect(call).not.toHaveBeenCalled()
  }
})
