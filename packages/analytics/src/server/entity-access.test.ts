import { describe, expect, it } from 'vitest'
import { BUILTIN_ROLES } from '@beaconhs/db/schema'
import { discoverEntities } from './discover'
import { readableAnalyticsEntities } from './entity-access'

const open = (...permissions: string[]) =>
  readableAnalyticsEntities(discoverEntities(), (permission) => permissions.includes(permission))
const keys = (...permissions: string[]) => new Set(open(...permissions).map((e) => e.key))

describe('readableAnalyticsEntities', () => {
  it('gives a reader without tenant-wide permissions the directory only', () => {
    const tables = [...keys('insights.read', 'reports.read', 'incidents.read.site', 'ca.read.self')]
    expect(tables.sort()).toEqual([
      'crews',
      'departments',
      'org_units',
      'people',
      'person_group_memberships',
      'person_groups',
      'person_title_assignments',
      'person_titles',
      'trades',
    ])
  })

  it('opens a module, its child tables and its report views together', () => {
    const incidents = keys('incidents.read.all')
    for (const key of ['incidents', 'incident_injuries', 'incident_rates'])
      expect(incidents).toContain(key)
    expect(incidents).not.toContain('corrective_actions')
    const equipment = keys('equipment.read.all')
    for (const key of [
      'equipment_items',
      'equipment_fleet',
      'truck_log_entries',
      'vehicle_log_monthly',
    ])
      expect(equipment).toContain(key)
  })

  it('needs document management for documents, which include drafts', () => {
    expect(keys('documents.read')).not.toContain('document_versions')
    expect(keys('documents.manage')).toContain('document_versions')
  })

  it('keeps assessment answer keys from people who can only read training', () => {
    const reader = keys('training.read.all')
    expect(reader).toContain('training_assessments')
    expect(reader).not.toContain('training_assessment_type_questions')
    expect(reader).not.toContain('training_assessment_results')
    expect(keys('training.course.manage')).toContain('training_assessment_type_questions')
  })

  it('shows person columns outside the directory to people managers only', () => {
    // The catalogue leaves private columns out for everyone; one added later stays restricted.
    const people = discoverEntities().find((e) => e.key === 'people')!
    const catalogue = [
      { ...people, columns: [...people.columns, { ...people.columns[0]!, key: 'new_column' }] },
    ]
    const columns = (...permissions: string[]) =>
      readableAnalyticsEntities(catalogue, (permission) =>
        permissions.includes(permission),
      )[0]!.columns.map((c) => c.key)
    expect(columns()).toContain('department_id')
    expect(columns()).not.toContain('new_column')
    expect(columns('admin.org.manage')).toContain('new_column')
    for (const key of ['date_of_birth', 'emergency_contact_phone', 'notes', 'badge_token'])
      expect(columns('admin.org.manage')).not.toContain(key)
  })

  it('drops joins into sources that are not readable', () => {
    for (const entity of open('incidents.read.all')) {
      for (const relation of entity.relations ?? [])
        expect(keys('incidents.read.all')).toContain(relation.target)
    }
  })

  it('keeps an unclassified table for settings administrators', () => {
    const table = { ...discoverEntities()[0]!, key: 'brand_new', table: 'brand_new' }
    expect(readableAnalyticsEntities([table], (p) => p === 'insights.read')).toEqual([])
    expect(readableAnalyticsEntities([table], (p) => p === 'admin.settings.manage')).toHaveLength(1)
  })

  it('leaves safety managers every operational headline source', () => {
    const safetyManager = keys(...BUILTIN_ROLES.safety_manager!.permissions)
    const headline = discoverEntities().filter((e) => e.primary)
    expect(headline.filter((e) => !safetyManager.has(e.key)).map((e) => e.key)).toEqual([])
  })
})
