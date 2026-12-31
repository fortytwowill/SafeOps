import 'server-only'

// Not a 'use server' module: the loader takes a request context and must not
// be callable from the browser.

import { and, asc, eq, isNull } from 'drizzle-orm'
import { activePeopleWhere, primaryPersonTitleName } from '@beaconhs/db'
import { people } from '@beaconhs/db/schema'
import type { RequestContext } from '@beaconhs/tenant'

type LinkablePerson = {
  id: string
  name: string
  hint: string | null
}

/**
 * Data for the "Linked person record" control: the person currently linked to
 * this account in the active tenant (if any) plus the active, unlinked people
 * that can be chosen. People already linked to a DIFFERENT account are excluded
 * so the picker can never silently steal another user's link.
 */
export async function loadPersonLinkData(
  ctx: RequestContext,
  userId: string,
): Promise<{ linked: LinkablePerson | null; options: LinkablePerson[] }> {
  return ctx.db(async (tx) => {
    const rows = await tx
      .select({
        id: people.id,
        firstName: people.firstName,
        lastName: people.lastName,
        employeeNo: people.employeeNo,
        jobTitle: primaryPersonTitleName(people.id, people.tenantId),
        userId: people.userId,
      })
      .from(people)
      .where(activePeopleWhere())
      .orderBy(asc(people.lastName), asc(people.firstName))
    const toItem = (r: (typeof rows)[number]): LinkablePerson => ({
      id: r.id,
      name: `${r.firstName} ${r.lastName}`.trim(),
      hint: r.employeeNo ?? r.jobTitle ?? null,
    })
    const [linked] = await tx
      .select({
        id: people.id,
        firstName: people.firstName,
        lastName: people.lastName,
        employeeNo: people.employeeNo,
        jobTitle: primaryPersonTitleName(people.id, people.tenantId),
        userId: people.userId,
      })
      .from(people)
      .where(and(eq(people.userId, userId), isNull(people.deletedAt)))
      .limit(1)
    return {
      linked: linked ? toItem(linked) : null,
      // Unlinked people + (defensively) the one already ours.
      options: rows.filter((r) => !r.userId || r.userId === userId).map(toItem),
    }
  })
}
