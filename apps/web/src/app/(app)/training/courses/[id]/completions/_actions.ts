'use server'

import { revalidatePath } from 'next/cache'
import { and, eq } from 'drizzle-orm'
import { trainingEnrollments } from '@beaconhs/db/schema'
import { requireRequestContext } from '@/lib/auth'
import { assertCanManageModule } from '@/lib/module-admin/guard'
import { recordAuditInTransaction } from '@/lib/audit'
import { optionalTextInput } from '@/lib/mutation-input'
import { requireTrainingUuid } from '@/lib/training-mutation-validation'
import {
  completeReviewedEnrollment,
  requiredLessonsDoneWhere,
  staffCompletionKind,
} from '../../../learn/_lib/completion'
import { requireOpenTrainingEnrollment } from '../../../learn/_lib/enrollment'

export async function completeCourseEnrollment(
  courseId: string,
  enrollmentId: string,
  formData: FormData,
): Promise<void> {
  const ctx = await requireRequestContext()
  assertCanManageModule(ctx, 'training')
  courseId = requireTrainingUuid(courseId, 'Course')
  enrollmentId = requireTrainingUuid(enrollmentId, 'Enrollment')
  const note = optionalTextInput(formData.get('note'), 'Verification note', 2_000)
  const reviewerTenantUserId = ctx.membership?.id
  if (!reviewerTenantUserId) throw new Error('An active tenant membership is required.')

  await ctx.db(async (tx) => {
    const enrollment = await requireOpenTrainingEnrollment(tx, {
      enrollmentId,
      expectedCourseId: courseId,
    })
    const kind = await staffCompletionKind(tx, { ...enrollment, id: courseId })
    if (!kind) throw new Error('This course is not completed from this screen.')
    if (kind === 'online' && !enrollment.completionRequestedAt) {
      throw new Error('The learner has not submitted this course for verification.')
    }
    if (kind === 'signoff') {
      const [finished] = await tx
        .select({ id: trainingEnrollments.id })
        .from(trainingEnrollments)
        .where(and(eq(trainingEnrollments.id, enrollmentId), requiredLessonsDoneWhere(tx)))
      if (!finished) throw new Error('The learner has not finished the required lessons.')
    }
    const completion = await completeReviewedEnrollment(tx, {
      tenantId: ctx.tenantId,
      enrollmentId,
      courseId,
      personId: enrollment.personId,
      reviewerTenantUserId,
      reviewNote: note,
      instructor: kind === 'online' ? 'Online course' : 'Evaluator sign-off',
      timeZone: ctx.timezone,
    })
    await recordAuditInTransaction(tx, ctx, {
      entityType: 'training_enrollment',
      entityId: enrollmentId,
      action: kind === 'online' ? 'update' : 'sign',
      summary:
        kind === 'online'
          ? `Verified online course completion — issued record ${completion.recordId}`
          : `Signed off course — issued record ${completion.recordId}`,
      after: {
        recordId: completion.recordId,
        certificateId: completion.certificateId,
        completionReviewedByTenantUserId: reviewerTenantUserId,
      },
      metadata: { courseId, note },
      dedupKey: `training.course-completion-verified:${enrollmentId}`,
    })
  })

  revalidatePath(`/training/courses/${courseId}/completions`)
  revalidatePath(`/training/courses/${courseId}`)
  revalidatePath('/training/records')
  revalidatePath('/my/training')
  revalidatePath('/compliance/mine')
}
