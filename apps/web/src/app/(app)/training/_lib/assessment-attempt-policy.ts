/** Per person and assessment, in any 24 hours. Training staff can start more. */
export const SELF_STARTED_ATTEMPTS_PER_DAY = 5

/** A start the candidate can only wait out; its message is shown to them as is. */
export class AttemptLimitError extends Error {}

export type AttemptStartFailure = { error: string }

export function attemptStartFailure(error: unknown): AttemptStartFailure {
  if (error instanceof AttemptLimitError) return { error: error.message }
  throw error
}

/**
 * Whether each question may be marked right or wrong. A candidate who has not
 * passed can start again, so the marks would give them the answers.
 */
export function showsQuestionResults(passed: boolean | null, viewerIsStaff: boolean): boolean {
  return passed === true || viewerIsStaff
}

export type AssessmentAttemptSource = 'standalone' | 'lesson_quiz'

/**
 * Standalone course-linked assessments issue their own training record when
 * passed. Lesson quizzes are only one completion gate inside an enrollment, so
 * the course completion path must remain the sole record issuer.
 */
export function assessmentAttemptRecordCourseId(
  linkedCourseId: string | null,
  source: AssessmentAttemptSource,
): string | null {
  return source === 'lesson_quiz' ? null : linkedCourseId
}
