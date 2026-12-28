import { randomUUID } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import type { RequestContext } from '@beaconhs/tenant'

const auth = vi.hoisted(() => ({ context: null as unknown }))
const storage = vi.hoisted(() => ({ putObject: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/auth', () => ({ requireRequestContext: async () => auth.context }))
vi.mock('@beaconhs/storage', async (original) => ({
  ...(await original<typeof import('@beaconhs/storage')>()),
  putObject: storage.putObject,
}))

import { acknowledgeDocument, addSignOffSigner } from '@/app/(app)/documents/[id]/_ack-actions'
import { advanceWorkflowStep, signWorkflowStep } from '@/app/(app)/apps/responses/[id]/_actions'
import { signCrewMember, signOwnAssessment } from '@/app/(app)/hazard-assessments/_signing-actions'
import {
  markLessonComplete,
  requestOnlineCourseCompletion,
} from '@/app/(app)/training/learn/_actions'
import { submitAssessmentAttempt } from '@/app/(app)/training/_actions/assessments'
import { acknowledgeTitleTask } from '@/app/(app)/people/_actions/titles'
import { resolveFlowGate } from './flows/gate-actions'
import { withStoredSignatureAttachment } from './signature-storage'

const id = randomUUID()
const ink =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
const context = {
  tenantId: id,
  userId: id,
  personId: id,
  membership: { id, displayName: 'Worker' },
  isSuperAdmin: true,
  locale: 'en',
  permissions: new Set(['*']),
  scopes: [{ type: 'tenant' }],
  impersonation: { realUserId: 'admin', realName: 'Admin' },
  db: async () => {
    throw new Error('reached the database')
  },
} as unknown as RequestContext

const task = new FormData()
task.set('taskId', id)
task.set('personId', id)

const ATTESTATIONS: Record<string, () => Promise<unknown>> = {
  'acknowledge a document': () => acknowledgeDocument({ documentId: id }),
  'sign a group sign-off sheet': () =>
    addSignOffSigner({ documentId: id, versionId: id, personId: id, signatureDataUrl: ink }),
  'sign a workflow step': () =>
    signWorkflowStep({ responseId: id, stepKey: 'review', signatureDataUrl: ink }),
  'complete a workflow step': () => advanceWorkflowStep({ responseId: id, currentStepKey: 'a' }),
  'sign their hazard assessment': () => signOwnAssessment(id, 1, ink, true),
  'sign a crew slot': () => signCrewMember(id, 1, ink),
  'complete a lesson': () => markLessonComplete(id, id),
  'finish an online course': () => requestOnlineCourseCompletion(id),
  'submit an assessment': () => submitAssessmentAttempt(id),
  'acknowledge a job-title task': () => acknowledgeTitleTask(task),
  'approve a flow gate': () => resolveFlowGate({ gateId: id, decision: 'approve' }),
  'store any signature': () => withStoredSignatureAttachment(context, ink, async () => null),
}

describe('an administrator viewing as a member', () => {
  it.each(Object.entries(ATTESTATIONS))('cannot %s', async (_name, attest) => {
    auth.context = context
    const outcome = await attest().catch((error: Error) => ({ error: error.message }))
    expect(outcome).toMatchObject({ error: expect.stringContaining('viewing as another user') })
    expect(storage.putObject).not.toHaveBeenCalled()
  })
})
