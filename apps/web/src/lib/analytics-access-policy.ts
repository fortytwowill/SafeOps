import type { AnalyticsEntity } from '@beaconhs/analytics'
import {
  can,
  canAccessTemplate,
  type RequestContext,
  type TemplateAccessDescriptor,
} from '@beaconhs/tenant'

type AnalyticsTemplate = TemplateAccessDescriptor & { id: string; name: string }

/** Builder apps visible to analytics use the same operational policy as the
 * app launcher: live, published, and allowed for the current effective role. */
export function accessibleAnalyticsTemplates(
  ctx: RequestContext,
  templates: readonly AnalyticsTemplate[],
  effectiveRoleKeys: ReadonlySet<string>,
): AnalyticsTemplate[] {
  return templates.filter((template) =>
    canAccessTemplate(ctx, template, effectiveRoleKeys, 'operate'),
  )
}

/** Defence-in-depth for catalogs assembled from schema discovery. Raw Builder
 * storage is never a custom analytics source; only authorized scoped entities
 * are added after this filter. */
export function removeRawBuilderEntities(entities: readonly AnalyticsEntity[]): AnalyticsEntity[] {
  const scopedAppKey =
    /^form_responses:[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
  const safe = entities.filter(
    (entity) => !entity.table.startsWith('form_') || scopedAppKey.test(entity.key),
  )
  const keys = new Set(safe.map((entity) => entity.key))
  return safe.map((entity) => ({
    ...entity,
    relations: entity.relations?.filter((relation) => keys.has(relation.target)),
  }))
}

/**
 * Who may build a query on a table: the permission that shows every record of its
 * module. Row security limits a query to the tenant only, so a site or own-records
 * reader would otherwise see everyone's. `null`: any member can open these pages.
 * A table that matches nothing is refused.
 */
const AUTHOR_PERMISSION: readonly (readonly [tables: RegExp, permission: string | null])[] = [
  [/^(incident|report_incident_)/, 'incidents.read.all'],
  [/^(corrective_actions$|ca_)/, 'ca.read.all'],
  [/^journal_/, 'journals.read.all'],
  [/^hazid_/, 'hazid.read.all'],
  [/^inspection_/, 'inspections.read.all'],
  [/^(form_responses$|report_monitored_sessions$)/, 'forms.response.read.all'],
  [/^document/, 'documents.manage'],
  [/^(equipment_|truck_|vehicle_|report_equipment_|report_vehicle_)/, 'equipment.read.all'],
  [/^ppe_/, 'ppe.read.all'],
  [/^(training_|report_training_|report_skill_)/, 'training.read.all'],
  [/^compliance_/, 'compliance.read'],
  [/^safe_distance_/, 'tools.safe-distance.use'],
  [/^(person_work_days|job_title_task_acknowledgments)$/, 'admin.org.manage'],
  [
    /^(people|person_|org_units$|departments$|crews$|trades$|customer_contacts$|job_title_tasks$)/,
    null,
  ],
]

/** The part of the catalogue the caller may build cards and reports on. Running a card
 * or report that someone else published does not go through this. */
export function authorableEntities(
  ctx: RequestContext,
  entities: readonly AnalyticsEntity[],
): AnalyticsEntity[] {
  const allowed = entities.filter((entity) => {
    const rule = AUTHOR_PERMISSION.find(([tables]) => tables.test(entity.table))
    return !!rule && (rule[1] === null || ctx.isSuperAdmin || can(ctx, rule[1]))
  })
  const keys = new Set(allowed.map((entity) => entity.key))
  return allowed.map((entity) => ({
    ...entity,
    relations: entity.relations?.filter((relation) => keys.has(relation.target)),
  }))
}

/** Result-cache namespace. Active-role identity is included even if two roles
 * happen to authorize the same templates today, preventing role-switch cache
 * reuse and leaving revocation changes isolated by the authorized app set. */
export function analyticsAccessScopeKey(args: {
  activeRoleId?: string | null
  effectiveRoleKeys: ReadonlySet<string>
  templateIds: readonly string[]
  /** What the caller may read: permissions differ between people with the same roles. */
  entities: readonly Pick<AnalyticsEntity, 'key' | 'columns'>[]
}): string {
  return JSON.stringify({
    role: args.activeRoleId ?? 'all',
    roleKeys: [...args.effectiveRoleKeys].sort(),
    templates: [...args.templateIds].sort(),
    entities: args.entities.map((entity) => `${entity.key}:${entity.columns.length}`).sort(),
  })
}
