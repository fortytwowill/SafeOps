// Shared assessment-attempt creation — the one place that snapshots a type's
// questions onto a new training_assessments row (+ one result shell per
// question). Used by the proctor "New assessment" flow and the LMS lesson-quiz
// launcher so the attempt shape can never drift between the two paths.

import { and, asc, count, eq, gt, isNull, sql } from 'drizzle-orm'
import { activePeopleWhere, type Database } from '@beaconhs/db'
import {
  people,
  trainingAssessmentResults,
  trainingAssessmentTypeQuestions,
  trainingAssessmentTypes,
  trainingAssessments,
  trainingLessons,
} from '@beaconhs/db/schema'
import {
  AttemptLimitError,
  SELF_STARTED_ATTEMPTS_PER_DAY,
  assessmentAttemptRecordCourseId,
  type AssessmentAttemptSource,
} from './assessment-attempt-policy'

/**
 * Repeating an assessment while changing one answer at a time finds every right
 * answer. Cancelled and deleted attempts count, so dropping one gains nothing.
 */
async function assertAttemptsLeft(
  tx: Database,
  args: { tenantId: string; typeId: string; personId: string },
): Promise<void> {
  // Two starts at once must not both see the last free attempt.
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtext(${`assessment:${args.personId}:${args.typeId}`}))`,
  )
  const [recent] = await tx
    .select({ n: count() })
    .from(trainingAssessments)
    .where(
      and(
        eq(trainingAssessments.tenantId, args.tenantId),
        eq(trainingAssessments.personId, args.personId),
        eq(trainingAssessments.typeId, args.typeId),
        gt(trainingAssessments.createdAt, sql`now() - interval '24 hours'`),
      ),
    )
  if (recent!.n >= SELF_STARTED_ATTEMPTS_PER_DAY)
    throw new AttemptLimitError(
      'You have used all your attempts for today. Try again tomorrow, or ask training staff to start one for you.',
    )
}

/** Whether a live lesson of the linked course uses this assessment as its quiz. */
async function isCourseQuiz(
  tx: Database,
  type: { id: string; courseId: string | null },
): Promise<boolean> {
  if (!type.courseId) return false
  const [lesson] = await tx
    .select({ id: trainingLessons.id })
    .from(trainingLessons)
    .where(
      and(
        eq(trainingLessons.courseId, type.courseId),
        eq(trainingLessons.assessmentTypeId, type.id),
        eq(trainingLessons.kind, 'quiz'),
        isNull(trainingLessons.deletedAt),
      ),
    )
    .limit(1)
  return Boolean(lesson)
}

/**
 * Create an in-progress attempt with per-question result shells. Soft-deleted
 * types are always rejected; pass `requireActive` where attempts must come from
 * the live catalogue (the standalone attempt flow). Lesson quizzes skip the
 * active check so a type hidden from the catalogue keeps working for the
 * lessons still wired to it.
 *
 * Graded attempts include every question in the points denominator. Free-text
 * answers move to manual review after submission. Completion-only attempts
 * persist answers without calculating a score.
 */
export async function createAssessmentAttempt(
  tx: Database,
  args: {
    tenantId: string
    typeId: string
    personId: string
    complianceObligationId?: string | null
    requireActive?: boolean
    source?: AssessmentAttemptSource
    /** The candidate started it alone, without training staff. */
    selfStarted?: boolean
  },
): Promise<{ attempt: typeof trainingAssessments.$inferSelect; created: boolean }> {
  const [type] = await tx
    .select()
    .from(trainingAssessmentTypes)
    .where(
      and(eq(trainingAssessmentTypes.id, args.typeId), isNull(trainingAssessmentTypes.deletedAt)),
    )
    .limit(1)
  if (!type) throw new Error('Assessment type not found')
  if (args.requireActive && !type.active) throw new Error('This assessment type is inactive.')

  if (args.complianceObligationId) {
    const [existing] = await tx
      .select()
      .from(trainingAssessments)
      .where(
        and(
          eq(trainingAssessments.tenantId, args.tenantId),
          eq(trainingAssessments.complianceObligationId, args.complianceObligationId),
          eq(trainingAssessments.personId, args.personId),
          eq(trainingAssessments.typeId, args.typeId),
          eq(trainingAssessments.status, 'in_progress'),
          isNull(trainingAssessments.deletedAt),
        ),
      )
      .limit(1)
    if (existing) return { attempt: existing, created: false }
  }

  const [person] = await tx
    .select({ id: people.id })
    .from(people)
    .where(
      and(eq(people.tenantId, args.tenantId), eq(people.id, args.personId), activePeopleWhere()),
    )
    .limit(1)
  if (!person) throw new Error('Choose an active person for this assessment')

  if (args.selfStarted) await assertAttemptsLeft(tx, args)

  const questions = await tx
    .select()
    .from(trainingAssessmentTypeQuestions)
    .where(eq(trainingAssessmentTypeQuestions.typeId, type.id))
    .orderBy(asc(trainingAssessmentTypeQuestions.entityOrder))
  if (questions.length === 0) {
    throw new Error('This assessment has no questions and cannot be started.')
  }

  const pointsPossible = type.graded
    ? questions.reduce((sum, question) => sum + (question.points ?? 1), 0)
    : null

  const [attempt] = await tx
    .insert(trainingAssessments)
    .values({
      tenantId: args.tenantId,
      typeId: type.id,
      personId: args.personId,
      courseId: assessmentAttemptRecordCourseId(
        type.courseId,
        args.selfStarted && (await isCourseQuiz(tx, type))
          ? 'lesson_quiz'
          : (args.source ?? 'standalone'),
      ),
      graded: type.graded,
      complianceObligationId: args.complianceObligationId ?? null,
      passingScore: type.passingScore,
      pointsPossible,
      status: 'in_progress',
    })
    .onConflictDoNothing({
      target: [
        trainingAssessments.tenantId,
        trainingAssessments.complianceObligationId,
        trainingAssessments.personId,
      ],
      where: sql`${trainingAssessments.complianceObligationId} is not null and ${trainingAssessments.status} = 'in_progress' and ${trainingAssessments.deletedAt} is null`,
    })
    .returning()
  if (!attempt) {
    if (!args.complianceObligationId) throw new Error('Failed to create assessment attempt')
    const [concurrent] = await tx
      .select()
      .from(trainingAssessments)
      .where(
        and(
          eq(trainingAssessments.tenantId, args.tenantId),
          eq(trainingAssessments.complianceObligationId, args.complianceObligationId),
          eq(trainingAssessments.personId, args.personId),
          eq(trainingAssessments.typeId, args.typeId),
          eq(trainingAssessments.status, 'in_progress'),
          isNull(trainingAssessments.deletedAt),
        ),
      )
      .limit(1)
    if (!concurrent) throw new Error('The active assigned assessment attempt is inconsistent')
    return { attempt: concurrent, created: false }
  }

  if (questions.length > 0) {
    await tx.insert(trainingAssessmentResults).values(
      questions.map((q, index) => ({
        tenantId: args.tenantId,
        assessmentId: attempt.id,
        questionId: q.id,
        promptSnapshot: q.prompt,
        positionSnapshot: index + 1,
        helpTextSnapshot: q.helpText,
        correctAnswerSnapshot: q.correctAnswer,
        kindSnapshot: q.kind,
        optionsSnapshot: q.options,
        mandatorySnapshot: q.mandatory,
        pointsPossible: q.points ?? 1,
      })),
    )
  }
  return { attempt, created: true }
}
