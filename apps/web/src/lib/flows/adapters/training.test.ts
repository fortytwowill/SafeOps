import { describe, expect, it, vi } from 'vitest'
import type { RequestContext } from '@beaconhs/tenant'

vi.mock('server-only', () => ({}))
import { buildFlowAdapter } from '../registry'

function context(permissions: string[]) {
  return {
    tenantId: 'tenant',
    timezone: 'America/Toronto',
    isSuperAdmin: permissions.includes('*'),
    permissions: new Set(permissions),
    db: vi
      .fn()
      .mockResolvedValueOnce([
        { a: { status: 'submitted', graded: true, score: 50, passingScore: 80, passed: false } },
      ])
      .mockResolvedValueOnce([
        {
          prompt: 'First step?',
          kind: 'single_choice',
          correct: false,
          options: null,
          answer: 'Run',
          correctAnswer: 'Stop',
        },
      ]),
  } as unknown as RequestContext
}

async function correctAnswer(permissions: string[], forViewer?: boolean) {
  const adapter = buildFlowAdapter(context(permissions), 'module', 'training', 'id', { forViewer })
  const { questions } = (await adapter!.loadValues()) as { questions: { correct_answer: string }[] }
  return questions[0]!.correct_answer
}

describe('training assessment answer key', () => {
  it('is left out of flow runs, which hold every permission whoever receives the message', async () => {
    expect(await correctAnswer(['*'])).toBe('')
  })

  it('is given to a signed-in proctor and withheld from the candidate', async () => {
    expect(await correctAnswer(['training.record.create'], true)).toBe('Stop')
    expect(await correctAnswer(['training.read.self'], true)).toBe('')
  })
})

describe('training assessment question marks', () => {
  async function marks(permissions: string[]) {
    const adapter = buildFlowAdapter(context(permissions), 'module', 'training', 'id', {
      forViewer: true,
    })
    const { questions } = (await adapter!.loadValues()) as {
      questions: { result: string; is_incorrect: boolean; points: string }[]
    }
    return questions[0]!
  }

  it('are hidden from a candidate who has not passed and shown to staff', async () => {
    expect(await marks(['training.read.self'])).toMatchObject({
      result: 'Not shown',
      is_incorrect: false,
      points: '',
    })
    expect(await marks(['training.record.create'])).toMatchObject({
      result: 'Incorrect',
      is_incorrect: true,
    })
  })
})
