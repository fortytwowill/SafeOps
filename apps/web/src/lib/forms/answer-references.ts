import 'server-only'

import { and, eq, inArray, isNull } from 'drizzle-orm'
import { activePeopleWhere, type Database } from '@beaconhs/db'
import { orgUnits, people, type FormSchemaV1 } from '@beaconhs/db/schema'
import type { ValidationError } from '@beaconhs/forms-core'
import { collectResponseEntityReferences } from './response-entity-references'

/**
 * Checks the people and locations that answers name: a person must be active and
 * a location must be of the level its field asks for. Pass `before` for an edit,
 * so someone who left since does not block changes to the other answers, even
 * when removing a row above moves them to another row.
 */
export async function answerReferenceErrors(
  tx: Database,
  tenantId: string,
  schema: FormSchemaV1,
  data: Record<string, unknown>,
  before: Record<string, unknown> = {},
): Promise<ValidationError[]> {
  const references = collectResponseEntityReferences
  const keyOf = (ref: ReturnType<typeof references>[number]) => `${ref.level ?? ref.kind}:${ref.id}`
  const known = new Set(references(schema, before).map(keyOf))
  const refs = references(schema, data).filter((ref) => !known.has(keyOf(ref)))
  const idsOf = (kind: 'person' | 'org_unit') => [
    ...new Set(refs.filter((ref) => ref.kind === kind).map((ref) => ref.id)),
  ]
  const personIds = idsOf('person')
  const orgUnitIds = idsOf('org_unit')
  if (personIds.length + orgUnitIds.length > 5_000) {
    return [{ fieldId: '', message: 'Response contains too many entity references' }]
  }
  const [foundPeople, foundOrgUnits] = await Promise.all([
    personIds.length
      ? tx
          .select({ id: people.id })
          .from(people)
          .where(
            and(eq(people.tenantId, tenantId), inArray(people.id, personIds), activePeopleWhere()),
          )
      : [],
    orgUnitIds.length
      ? tx
          .select({ id: orgUnits.id, level: orgUnits.level })
          .from(orgUnits)
          .where(
            and(
              eq(orgUnits.tenantId, tenantId),
              inArray(orgUnits.id, orgUnitIds),
              isNull(orgUnits.deletedAt),
            ),
          )
      : [],
  ])
  const activePeople = new Set(foundPeople.map((row) => row.id))
  const levels = new Map(foundOrgUnits.map((row) => [row.id, row.level]))
  return refs.flatMap((ref) => {
    if (ref.kind === 'person') {
      return activePeople.has(ref.id)
        ? []
        : [{ fieldId: ref.fieldId, message: 'Selected person is not active in this workspace' }]
    }
    return levels.get(ref.id) === ref.level
      ? []
      : [
          {
            fieldId: ref.fieldId,
            message: `Selected ${ref.level} is not available in this workspace`,
          },
        ]
  })
}
