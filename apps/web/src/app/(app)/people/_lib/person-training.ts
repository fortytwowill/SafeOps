import { and, desc, eq, isNull } from 'drizzle-orm'
import type { Database } from '@beaconhs/db'
import {
  trainingCourses,
  trainingRecords,
  trainingSkillAssignments,
  trainingSkillAuthorities,
  trainingSkillTypes,
} from '@beaconhs/db/schema'
import { can, type RequestContext } from '@beaconhs/tenant'
import { canManageModule } from '@/lib/module-admin/guard'

/** Same audience as a training record page: training staff, or the person themself. */
export function canSeePersonTraining(ctx: RequestContext, personId: string): boolean {
  return (
    canManageModule(ctx, 'training') ||
    can(ctx, 'training.read.all') ||
    can(ctx, 'training.record.create') ||
    (ctx.personId !== null && ctx.personId === personId)
  )
}

/** The person's training records and skills, newest first; empty when the viewer may not see them. */
export async function loadPersonTraining(ctx: RequestContext, tx: Database, personId: string) {
  if (!canSeePersonTraining(ctx, personId)) return { training: [], skills: [] }
  const [training, skills] = await Promise.all([
    tx
      .select({ record: trainingRecords, course: trainingCourses })
      .from(trainingRecords)
      .innerJoin(trainingCourses, eq(trainingCourses.id, trainingRecords.courseId))
      .where(and(eq(trainingRecords.personId, personId), isNull(trainingRecords.deletedAt)))
      .orderBy(desc(trainingRecords.completedOn)),
    tx
      .select({
        assignment: trainingSkillAssignments,
        skillType: trainingSkillTypes,
        authority: trainingSkillAuthorities,
      })
      .from(trainingSkillAssignments)
      .innerJoin(
        trainingSkillTypes,
        eq(trainingSkillTypes.id, trainingSkillAssignments.skillTypeId),
      )
      .leftJoin(
        trainingSkillAuthorities,
        eq(trainingSkillAuthorities.id, trainingSkillTypes.authorityId),
      )
      .where(
        and(
          eq(trainingSkillAssignments.personId, personId),
          isNull(trainingSkillAssignments.deletedAt),
        ),
      )
      .orderBy(desc(trainingSkillAssignments.grantedOn)),
  ])
  return { training, skills }
}
