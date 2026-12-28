import type { AnalyticsEntity } from '../semantic'

/**
 * Who may query each source. Analytics reads whole tables: no source can be
 * narrowed to the reader's own or site records, so a source needs the
 * permission that shows every row of it elsewhere in the app. The first match
 * on the start of the table name wins; holding any listed permission is enough.
 */
const SOURCE_READERS: readonly (readonly [prefix: string, permissions: readonly string[]])[] = [
  ['incident', ['incidents.read.all']],
  ['report_incident_', ['incidents.read.all']],
  ['corrective_actions', ['ca.read.all']],
  ['ca_', ['ca.read.all']],
  ['inspection_', ['inspections.read.all']],
  ['hazid_', ['hazid.read.all']],
  ['journal_', ['journals.read.all']],
  // These two hold the answer keys.
  ['training_assessment_type_questions', ['training.course.manage']],
  ['training_assessment_results', ['training.record.create', 'training.class.manage']],
  ['training_', ['training.read.all']],
  ['report_training_', ['training.read.all']],
  ['report_skill_', ['training.read.all']],
  ['equipment_', ['equipment.read.all']],
  ['truck_', ['equipment.read.all']],
  ['vehicle_log_', ['equipment.read.all']],
  ['report_equipment_', ['equipment.read.all']],
  ['report_vehicle_log_', ['equipment.read.all']],
  ['ppe_', ['ppe.read.all']],
  // Drafts and archived documents are in here; `documents.read` covers published ones only.
  ['document', ['documents.manage']],
  ['compliance_', ['compliance.read']],
  ['report_monitored_sessions', ['forms.response.read.all']],
  // Scoped Builder apps are authorized per app before they reach the catalogue.
  ['form_responses', []],
  ['safe_distance_', ['tools.safe-distance.use']],
  ['brief', ['briefs.manage']],
  // The directory every member can open. Its columns: DIRECTORY_COLUMNS.
  ['people', []],
  ['person_titles', []],
  ['person_title_assignments', []],
  ['person_groups', []],
  ['person_group_memberships', []],
  ['departments', []],
  ['trades', []],
  ['crews', []],
  ['org_units', []],
  ['person_', ['admin.org.manage']],
  ['job_title_', ['admin.org.manage']],
  ['customer_', ['admin.org.manage']],
]

/** Settings, logs and tables nobody has classified yet. */
const UNLISTED_READERS = ['admin.settings.manage']

/** What every member sees of a person. The rest of a profile, custom fields
 * included, is shown to its owner and to people managers only. */
const DIRECTORY_COLUMNS = new Set([
  'id',
  'user_id',
  'employee_no',
  'first_name',
  'last_name',
  'formal_name',
  'department_id',
  'trade_id',
  'crew_id',
  'location_org_unit_id',
  'email',
  'phone',
  'photo_attachment_id',
  'manager_person_id',
  'status',
  'group_ids',
  'title_ids',
  'created_at',
  'updated_at',
  'deleted_at',
])

/** The sources, columns and joins open to someone for whom `holds` answers. */
export function readableAnalyticsEntities(
  entities: readonly AnalyticsEntity[],
  holds: (permission: string) => boolean,
): AnalyticsEntity[] {
  const readable = entities.filter(({ table }) => {
    const rule = SOURCE_READERS.find(([prefix]) => table.startsWith(prefix))
    const permissions = rule ? rule[1] : UNLISTED_READERS
    return permissions.length === 0 || permissions.some(holds)
  })
  const keys = new Set(readable.map((entity) => entity.key))
  const seesPrivate = holds('admin.org.manage')
  return readable.map((entity) => ({
    ...entity,
    columns:
      entity.table === 'people' && !seesPrivate
        ? entity.columns.filter((column) => DIRECTORY_COLUMNS.has(column.key))
        : entity.columns,
    relations: entity.relations?.filter((relation) => keys.has(relation.target)),
  }))
}
