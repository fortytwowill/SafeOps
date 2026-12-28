// Shared enrollment-completion math — used by the learner's markLessonComplete
// AND the evaluator's sign-off. Recomputes progress % from the
// course's live lesson list; when every required lesson is complete it writes
// the training_records row (expiry from course.validForMonths), mints the
// certificate (+ verify token), and flips the enrollment to completed.

import { and, eq, exists, isNull, notExists, sql, type SQL } from 'drizzle-orm'
import type { Database } from '@beaconhs/db'
import {
  trainingCourses,
  trainingEnrollments,
  trainingLessonProgress,
  trainingLessons,
  trainingRecords,
} from '@beaconhs/db/schema'
import { materializeEvidenceTargetObligations } from '@beaconhs/compliance'
import { issueTrainingCertificate } from '@/lib/training-certificate-issuance'
import { assertTrainingEnrollmentOpen } from '@/lib/training-mutation-validation'
import { dateIsoInTimeZone } from '@/lib/datetime'
import { addMonthsIso } from '../../_lib/dates'
import { deliveryMeta, needsEvaluatorSignoff } from '../../_lib/delivery'

type CompletionResult = {
  completed: boolean
  newlyCompleted: boolean
  percent: number
  recordId: string | null
  certificateId: string | null
}

// Write the training_records row (expiry from course.validForMonths), mint the
// certificate (+ verify token), and flip the enrollment to completed. Shared by
// the lesson-based completion path and the self-directed online path.
async function issueCourseRecordAndComplete(
  tx: Database,
  args: {
    tenantId: string
    enrollmentId: string
    courseId: string
    personId: string
    instructor: string
    /** Completion day is taken on this clock (the person completing it). */
    timeZone: string
    currentLessonId?: string
    completionReview?: {
      reviewedAt: Date
      reviewerTenantUserId: string
      note: string | null
    }
  },
): Promise<{ recordId: string; certificateId: string }> {
  const {
    tenantId,
    enrollmentId,
    courseId,
    personId,
    instructor,
    timeZone,
    currentLessonId,
    completionReview,
  } = args
  const now = new Date()
  const [course] = await tx
    .select()
    .from(trainingCourses)
    .where(and(eq(trainingCourses.id, courseId), isNull(trainingCourses.deletedAt)))
    .limit(1)
  if (!course) throw new Error('Course not found')
  const completedOn = dateIsoInTimeZone(now, timeZone)
  const expiresOn = course.validForMonths ? addMonthsIso(completedOn, course.validForMonths) : null
  const [rec] = await tx
    .insert(trainingRecords)
    .values({
      tenantId,
      personId,
      courseId,
      source: 'self_paced',
      completedOn,
      expiresOn,
      instructor,
      details: null,
      certificateType: 'auto',
    })
    .returning()
  if (!rec) throw new Error('Could not issue the training record.')
  const cert = await issueTrainingCertificate(tx, { tenantId, recordId: rec.id })
  const [completedEnrollment] = await tx
    .update(trainingEnrollments)
    .set({
      status: 'completed',
      completedAt: now,
      progressPercent: 100,
      ...(currentLessonId ? { currentLessonId } : {}),
      ...(completionReview
        ? {
            // A sign-off course has no learner request; a review needs a date for one.
            completionRequestedAt: sql`coalesce(${trainingEnrollments.completionRequestedAt}, now())`,
            completionReviewedAt: completionReview.reviewedAt,
            completionReviewedByTenantUserId: completionReview.reviewerTenantUserId,
            completionReviewNote: completionReview.note,
          }
        : {}),
      recordId: rec.id,
    })
    .where(
      and(
        eq(trainingEnrollments.id, enrollmentId),
        eq(trainingEnrollments.courseId, courseId),
        eq(trainingEnrollments.personId, personId),
        eq(trainingEnrollments.status, 'in_progress'),
        isNull(trainingEnrollments.deletedAt),
      ),
    )
    .returning({ id: trainingEnrollments.id })
  if (!completedEnrollment) throw new Error('Enrollment is not active.')
  await materializeEvidenceTargetObligations(tx, tenantId, {
    sourceModule: 'training',
    targetRef: { courseId },
  })
  return { recordId: rec.id, certificateId: cert.id }
}

/**
 * How training staff finish the course from its completions screen: `online`
 * checks the provider, `signoff` stands in for the evaluation grid when the
 * course has no practical lesson to sign. Null when neither applies.
 */
export async function staffCompletionKind(
  tx: Database,
  course: Pick<typeof trainingCourses.$inferSelect, 'id' | 'deliveryType' | 'requiresEvaluator'>,
): Promise<'online' | 'signoff' | null> {
  if (course.deliveryType === 'online') return 'online'
  if (!deliveryMeta(course.deliveryType).autoIssuesRecord || !needsEvaluatorSignoff(course)) {
    return null
  }
  const [practical] = await tx
    .select({ id: trainingLessons.id })
    .from(trainingLessons)
    .where(
      and(
        eq(trainingLessons.courseId, course.id),
        eq(trainingLessons.kind, 'practical'),
        isNull(trainingLessons.deletedAt),
      ),
    )
    .limit(1)
  return practical ? null : 'signoff'
}

/** Over `training_enrollments`: every required lesson is done, and there is one. */
export function requiredLessonsDoneWhere(tx: Database): SQL {
  const required = and(
    eq(trainingLessons.courseId, trainingEnrollments.courseId),
    eq(trainingLessons.isRequired, true),
    isNull(trainingLessons.deletedAt),
  )
  const done = tx
    .select({ id: trainingLessonProgress.id })
    .from(trainingLessonProgress)
    .where(
      and(
        eq(trainingLessonProgress.enrollmentId, trainingEnrollments.id),
        eq(trainingLessonProgress.lessonId, trainingLessons.id),
        eq(trainingLessonProgress.status, 'completed'),
      ),
    )
  return and(
    exists(tx.select({ id: trainingLessons.id }).from(trainingLessons).where(required)),
    notExists(
      tx
        .select({ id: trainingLessons.id })
        .from(trainingLessons)
        .where(and(required, notExists(done))),
    ),
  )!
}

// Staff completion from the completions screen. The calling action verifies the
// training permission, the completion kind, and that the learner has finished
// before this shared record/certificate transaction runs.
export async function completeReviewedEnrollment(
  tx: Database,
  args: {
    tenantId: string
    enrollmentId: string
    courseId: string
    personId: string
    reviewerTenantUserId: string
    reviewNote: string | null
    instructor: string
    timeZone: string
  },
): Promise<CompletionResult> {
  const [enr] = await tx
    .select()
    .from(trainingEnrollments)
    .where(eq(trainingEnrollments.id, args.enrollmentId))
    .limit(1)
    .for('update')
  if (!enr) throw new Error('Enrollment not found')
  if (enr.courseId !== args.courseId || enr.personId !== args.personId) {
    throw new Error('Enrollment not found')
  }
  if (enr.status === 'completed') {
    return {
      completed: true,
      newlyCompleted: false,
      percent: 100,
      recordId: enr.recordId ?? null,
      certificateId: null,
    }
  }
  assertTrainingEnrollmentOpen(enr.status)
  const { recordId, certificateId } = await issueCourseRecordAndComplete(tx, {
    tenantId: args.tenantId,
    enrollmentId: args.enrollmentId,
    courseId: args.courseId,
    personId: args.personId,
    instructor: args.instructor,
    timeZone: args.timeZone,
    completionReview: {
      reviewedAt: new Date(),
      reviewerTenantUserId: args.reviewerTenantUserId,
      note: args.reviewNote,
    },
  })
  return { completed: true, newlyCompleted: true, percent: 100, recordId, certificateId }
}

export async function recomputeEnrollmentCompletion(
  tx: Database,
  args: {
    tenantId: string
    enrollmentId: string
    courseId: string
    personId: string
    currentLessonId?: string
    timeZone: string
  },
): Promise<CompletionResult> {
  const { tenantId, enrollmentId, courseId, personId, currentLessonId, timeZone } = args

  const [enr] = await tx
    .select()
    .from(trainingEnrollments)
    .where(eq(trainingEnrollments.id, enrollmentId))
    .limit(1)
    .for('update')
  if (!enr) throw new Error('Enrollment not found')
  if (enr.courseId !== courseId || enr.personId !== personId) {
    throw new Error('Enrollment not found')
  }
  if (enr.status === 'completed') {
    return {
      completed: true,
      newlyCompleted: false,
      percent: 100,
      recordId: enr.recordId ?? null,
      certificateId: null,
    }
  }
  assertTrainingEnrollmentOpen(enr.status)

  const [course] = await tx
    .select({
      deliveryType: trainingCourses.deliveryType,
      requiresEvaluator: trainingCourses.requiresEvaluator,
    })
    .from(trainingCourses)
    .where(and(eq(trainingCourses.id, courseId), isNull(trainingCourses.deletedAt)))
    .limit(1)
  if (!course) throw new Error('Course not found')
  // Classroom (instructor issues records at class completion) and external
  // certificate (manual entry) never mint a record from the enrollment path —
  // finishing the content just marks the enrollment complete.
  const autoIssues = deliveryMeta(course.deliveryType).autoIssuesRecord

  const lessons = await tx
    .select()
    .from(trainingLessons)
    .where(and(eq(trainingLessons.courseId, courseId), isNull(trainingLessons.deletedAt)))
  const progressRows = await tx
    .select()
    .from(trainingLessonProgress)
    .where(eq(trainingLessonProgress.enrollmentId, enrollmentId))
  const completedIds = new Set(
    progressRows.filter((p) => p.status === 'completed').map((p) => p.lessonId),
  )

  const total = lessons.length || 1
  const completedCount = lessons.filter((l) => completedIds.has(l.id)).length
  const percent = Math.round((completedCount / total) * 100)
  const required = lessons.filter((l) => l.isRequired)
  const allRequiredDone = required.length > 0 && required.every((l) => completedIds.has(l.id))

  // Only the evaluation grid completes a practical, and it stores the signature.
  const practicalIds = new Set(lessons.filter((l) => l.kind === 'practical').map((l) => l.id))
  const signedOff = progressRows.some(
    (p) =>
      p.status === 'completed' &&
      p.evaluationSignatureAttachmentId !== null &&
      practicalIds.has(p.lessonId),
  )
  const awaitsSignoff = autoIssues && needsEvaluatorSignoff(course) && !signedOff

  if (allRequiredDone && !awaitsSignoff) {
    if (autoIssues) {
      const { recordId, certificateId } = await issueCourseRecordAndComplete(tx, {
        tenantId,
        enrollmentId,
        courseId,
        personId,
        instructor: 'Self-paced course',
        timeZone,
        currentLessonId,
      })
      return {
        completed: true,
        newlyCompleted: true,
        percent: 100,
        recordId,
        certificateId,
      }
    }
    // Content finished, but the record is issued elsewhere (instructor at class
    // completion). Mark the enrollment complete without a record/certificate.
    const [completedEnrollment] = await tx
      .update(trainingEnrollments)
      .set({
        status: 'completed',
        completedAt: new Date(),
        progressPercent: 100,
        ...(currentLessonId ? { currentLessonId } : {}),
      })
      .where(
        and(
          eq(trainingEnrollments.id, enrollmentId),
          eq(trainingEnrollments.courseId, courseId),
          eq(trainingEnrollments.personId, personId),
          eq(trainingEnrollments.status, 'in_progress'),
          isNull(trainingEnrollments.deletedAt),
        ),
      )
      .returning({ id: trainingEnrollments.id })
    if (!completedEnrollment) throw new Error('Enrollment is not active.')
    await materializeEvidenceTargetObligations(tx, tenantId, {
      sourceModule: 'training',
      targetRef: { courseId },
    })
    return {
      completed: true,
      newlyCompleted: true,
      percent: 100,
      recordId: null,
      certificateId: null,
    }
  }

  const [updatedEnrollment] = await tx
    .update(trainingEnrollments)
    .set({
      status: 'in_progress',
      progressPercent: percent,
      ...(currentLessonId ? { currentLessonId } : {}),
    })
    .where(
      and(
        eq(trainingEnrollments.id, enrollmentId),
        eq(trainingEnrollments.courseId, courseId),
        eq(trainingEnrollments.personId, personId),
        eq(trainingEnrollments.status, 'in_progress'),
        isNull(trainingEnrollments.deletedAt),
      ),
    )
    .returning({ id: trainingEnrollments.id })
  if (!updatedEnrollment) throw new Error('Enrollment is not active.')
  return {
    completed: false,
    newlyCompleted: false,
    percent,
    recordId: null,
    certificateId: null,
  }
}
