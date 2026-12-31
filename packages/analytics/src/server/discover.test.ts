import { describe, expect, it } from 'vitest'
import { discoverEntities, discoverEntityMap } from './discover'

describe('analytics relationship discovery', () => {
  it('discovers tenant-preserving composite foreign keys by their business column', () => {
    const incidentRelations = discoverEntityMap().incidents?.relations ?? []

    expect(incidentRelations).toContainEqual({
      via: 'site_org_unit_id',
      target: 'org_units',
      foreignColumn: 'id',
      label: 'Site org unit',
    })
  })

  it('keeps ordinary single-column relationships discoverable', () => {
    const trainingRelations = discoverEntityMap().training_records?.relations ?? []

    expect(trainingRelations).toContainEqual({
      via: 'course_id',
      target: 'training_courses',
      foreignColumn: 'id',
      label: 'Course',
    })
  })

  it('never exposes tenant_id itself as a relation path', () => {
    for (const entity of Object.values(discoverEntityMap())) {
      expect(entity.relations?.some(({ via }) => via === 'tenant_id') ?? false, entity.key).toBe(
        false,
      )
    }
  })

  it('does not expose API credential or idempotency infrastructure as business data', () => {
    const keys = discoverEntities().map((entity) => entity.key)

    expect(keys).not.toContain('api_keys')
    expect(keys).not.toContain('api_idempotency_keys')
  })

  it('does not expose private messages, access rules, integration settings or AI output', () => {
    const keys = discoverEntities().map((entity) => entity.key)

    for (const key of [
      'sms_log',
      'brief_runs',
      'user_permission_overrides',
      'tenant_integrations',
      'sync_record_changes',
      'person_files',
    ])
      expect(keys).not.toContain(key)
  })

  it('excludes PIN, scan-token, and token-hash columns from discovered data', () => {
    const sensitive = new Set([
      'kiosk_pin',
      'station_pin',
      'qr_token',
      'bulk_qr_token',
      'verify_token',
      'verify_token_hash',
      'badge_token',
      'badge_token_hash',
      'key_hash',
    ])
    for (const entity of discoverEntities())
      expect(
        entity.columns.filter((column) => sensitive.has(column.key)),
        entity.key,
      ).toEqual([])
  })

  it('keeps private person details and imported source rows out of the catalogue', () => {
    const people = discoverEntityMap().people!
    const keys = people.columns.map((column) => column.key)

    expect(keys).toContain('status')
    for (const hidden of [
      'metadata',
      'notes',
      'date_of_birth',
      'hire_date',
      'termination_date',
      'external_employee_id',
      'badge_token',
      'badge_token_hash',
      'emergency_contact_name',
      'emergency_contact_phone',
    ])
      expect(keys, hidden).not.toContain(hidden)
    expect(people.relations?.map(({ via }) => via)).not.toContain('signature_attachment_id')
  })
})
