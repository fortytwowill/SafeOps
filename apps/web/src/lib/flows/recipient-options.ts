import { activePeopleWhere } from '@beaconhs/db'
import 'server-only'

// Active people / roles / departments for the send_email recipient pickers in
// the Flows canvas (person, department-managers, role targets). RLS-bound.

import { and, asc, desc, eq, isNull } from 'drizzle-orm'
import {
  attachments,
  complianceObligations,
  complianceAudience,
  customerContacts,
  departments,
  orgUnits,
  people,
  personGroups,
  roles,
} from '@beaconhs/db/schema'
import type { RequestContext } from '@beaconhs/tenant'

import { canOpenAttachment } from '@/lib/attachment-access'
import type { RecipientOptions } from './recipient-presentation'

// shortcut: only the newest 200 workbooks are offered, because each one needs an access check;
// add a search box if a tenant keeps more.
const MAX_TEMPLATE_CHOICES = 200

export async function loadRecipientOptions(ctx: RequestContext): Promise<RecipientOptions> {
  return ctx.db(async (tx) => {
    const ppl = await tx
      .select({ id: people.id, first: people.firstName, last: people.lastName })
      .from(people)
      .where(activePeopleWhere())
      .orderBy(asc(people.lastName), asc(people.firstName))
    const rls = await tx
      .select({ key: roles.key, name: roles.name })
      .from(roles)
      .orderBy(asc(roles.name))
    const depts = await tx
      .select({ id: departments.id, name: departments.name })
      .from(departments)
      .orderBy(asc(departments.name))
    const [pGroups, contacts, obligations, spreadsheets] = await Promise.all([
      tx
        .select({ id: personGroups.id, name: personGroups.name })
        .from(personGroups)
        .where(isNull(personGroups.deletedAt))
        .orderBy(asc(personGroups.name)),
      tx
        .select({
          id: customerContacts.id,
          name: customerContacts.name,
          email: customerContacts.email,
          orgUnitName: orgUnits.name,
        })
        .from(customerContacts)
        .innerJoin(orgUnits, eq(orgUnits.id, customerContacts.orgUnitId))
        .orderBy(asc(orgUnits.name), asc(customerContacts.name)),
      tx
        .select({
          id: complianceObligations.id,
          name: complianceObligations.title,
          workerType: complianceObligations.workerType,
        })
        .from(complianceObligations)
        .where(
          and(eq(complianceObligations.status, 'active'), isNull(complianceObligations.deletedAt)),
        )
        .orderBy(asc(complianceObligations.title)),
      tx
        .select({ id: attachments.id, name: attachments.filename })
        .from(attachments)
        .where(
          and(
            eq(attachments.kind, 'document'),
            eq(
              attachments.contentType,
              'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            ),
          ),
        )
        .orderBy(desc(attachments.createdAt))
        .limit(MAX_TEMPLATE_CHOICES),
    ])
    const audience = await tx
      .select({
        obligationId: complianceAudience.obligationId,
        kind: complianceAudience.kind,
        entityKey: complianceAudience.entityKey,
        excluded: complianceAudience.excluded,
      })
      .from(complianceAudience)
      .where(eq(complianceAudience.tenantId, ctx.tenantId))
    // The flow emails the workbook, so only offer files this person can open.
    const spreadsheetTemplates: typeof spreadsheets = []
    for (const file of spreadsheets)
      if (await canOpenAttachment(ctx, tx, file.id)) spreadsheetTemplates.push(file)
    spreadsheetTemplates.sort((a, b) => a.name.localeCompare(b.name))
    return {
      people: ppl.map((p) => ({ id: p.id, name: `${p.first} ${p.last}`.trim() })),
      roles: rls,
      departments: depts,
      personGroups: pGroups,
      contacts,
      obligations: obligations.map((obligation) => ({
        ...obligation,
        audience: audience
          .filter((item) => item.obligationId === obligation.id)
          .map(({ kind, entityKey, excluded }) => ({ kind, entityKey, excluded })),
      })),
      spreadsheetTemplates,
    }
  })
}
