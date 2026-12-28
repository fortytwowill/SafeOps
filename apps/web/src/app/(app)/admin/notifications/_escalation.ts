import { MAX_ESCALATION_STEPS } from '@beaconhs/db/schema'

export type EscalationStep = { afterDays: number; roleKeys: string[] }

export function uniq(input: string[]): string[] {
  return [...new Set(input.map((value) => value.trim()).filter(Boolean))]
}

/** The ladder to store: one step per day, in order. Steps on the same day are joined. */
export function cleanEscalation(
  steps: EscalationStep[],
  allowedRoleKeys: ReadonlySet<string>,
): EscalationStep[] {
  const rolesByDay = new Map<number, string[]>()
  for (const step of steps) {
    const afterDays = Math.min(365, Math.max(1, Math.round(step.afterDays || 1)))
    const roleKeys = uniq(step.roleKeys).filter((key) => allowedRoleKeys.has(key))
    if (roleKeys.length > 0)
      rolesByDay.set(afterDays, uniq([...(rolesByDay.get(afterDays) ?? []), ...roleKeys]))
  }
  // The worker queries every step for every overdue item of every tenant in turn.
  if (rolesByDay.size > MAX_ESCALATION_STEPS)
    throw new Error('Use no more than ten escalation steps.')
  return [...rolesByDay]
    .map(([afterDays, roleKeys]) => ({ afterDays, roleKeys }))
    .sort((a, b) => a.afterDays - b.afterDays)
}
