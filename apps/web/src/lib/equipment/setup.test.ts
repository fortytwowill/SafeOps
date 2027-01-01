import { describe, expect, it } from 'vitest'
import { emptyEquipmentSetup, equipmentSetupStepError, equipmentSetupSectionsError } from './setup'
describe('guided equipment creation', () => {
  it('requires identification or an explicit explanation rather than silently creating untitled records', () => {
    const value = {
      ...emptyEquipmentSetup('request'),
      categoryId: 'category',
      typeId: 'type',
      name: 'Mixer',
      assetTag: 'MX-1',
    }
    expect(equipmentSetupStepError(value, 1)).toMatch(/serial number/)
    expect(equipmentSetupStepError(value, 1, { skipIdentifyingDetails: true })).toBeNull()
    expect(
      equipmentSetupStepError({ ...value, fields: { vin: '1HGCM82633A004352' } }, 1),
    ).toBeNull()
    expect(equipmentSetupStepError({ ...value, fields: { licensePlate: 'ABC-123' } }, 1)).toBeNull()
    expect(
      equipmentSetupStepError(
        {
          ...value,
          identifyingDetailsUnavailable: true,
          identifyingDetailsReason: 'This item has no manufacturer serial.',
        },
        1,
      ),
    ).toBeNull()
    expect(equipmentSetupStepError({ ...value, fields: { serialNumber: 'SN-1' } }, 1)).toBeNull()
  })
  it('requires both inspection decisions and rejects an empty schedule', () => {
    const value = emptyEquipmentSetup('request')
    expect(equipmentSetupStepError(value, 2)).toMatch(/both inspection/)
    expect(
      equipmentSetupStepError(
        { ...value, preUseRequired: false, scheduledInspectionsRequired: true },
        2,
      ),
    ).toMatch(/Add the scheduled/)
    expect(
      equipmentSetupStepError(
        { ...value, preUseRequired: false, scheduledInspectionsRequired: false },
        2,
      ),
    ).toMatch(/Explain/)
  })
  it('requires an intentional maintenance decision and final confirmation', () => {
    const value = emptyEquipmentSetup('request')
    expect(equipmentSetupStepError(value, 3)).toMatch(/Choose/)
    expect(equipmentSetupStepError({ ...value, maintenanceRequired: true }, 3)).toMatch(
      /at least one/,
    )
    expect(equipmentSetupStepError(value, 4)).toMatch(/Review/)
    expect(equipmentSetupStepError({ ...value, reviewed: true }, 4)).toBeNull()
  })
  it('requires a current reading and a due point for active usage-based maintenance', () => {
    const value = {
      ...emptyEquipmentSetup('request'),
      maintenanceRequired: true,
      maintenance: [
        {
          name: 'Service',
          rules: [{ kind: 'meter' as const, meter: 'engine_hours', every: 250, dueAt: 1000 }],
          match: 'any' as const,
          isActive: true,
        },
      ],
    }
    expect(equipmentSetupStepError(value, 3)).toMatch(/current equipment reading/)
    expect(equipmentSetupStepError({ ...value, fields: { currentHours: '0' } }, 3)).toBeNull()
    expect(
      equipmentSetupStepError(
        { ...value, maintenance: [{ ...value.maintenance[0]!, isActive: false }] },
        3,
      ),
    ).toBeNull()
  })
  it('checks many rules against many counters without scanning the list for each rule', () => {
    let reads = 0
    const meters = Array.from({ length: 2_000 }, (_, index) => ({
      get id() {
        reads++
        return `counter-${index}`
      },
      name: 'Counter',
      unit: 'cycles',
      value: index,
    }))
    const rule = { kind: 'meter' as const, meter: 'counter-1999', every: 10, dueAt: 10 }
    const value = {
      ...emptyEquipmentSetup('request'),
      maintenanceRequired: true,
      maintenance: [
        {
          name: 'Service',
          rules: Array.from({ length: 1_000 }, () => rule),
          match: 'any' as const,
          isActive: true,
          meters,
        },
      ],
    }
    expect(equipmentSetupStepError(value, 3)).toBeNull()
    expect(reads).toBeLessThan(10_000)
    const missing = { ...value.maintenance[0]!, rules: [{ ...rule, meter: 'unknown' }] }
    expect(equipmentSetupStepError({ ...value, maintenance: [missing] }, 3)).toMatch(
      /each active custom counter/,
    )
  })
  it('shows only category-enabled groups and requires an explicit explanation for missing essentials', () => {
    const value = { ...emptyEquipmentSetup('request'), fields: { serialNumber: 'SN' } }
    expect(equipmentSetupSectionsError(value, [])).toBeNull()
    expect(equipmentSetupSectionsError(value, ['manufacture'])).toMatch(/Complete/)
    expect(
      equipmentSetupSectionsError({ ...value, fields: { manufacturer: 'Acme', model: 'M1' } }, [
        'manufacture',
      ]),
    ).toBeNull()
    expect(
      equipmentSetupSectionsError(
        {
          ...value,
          sections: {
            manufacture: { unavailable: true, reason: 'Label missing; awaiting supplier details.' },
          },
        },
        ['manufacture'],
      ),
    ).toBeNull()
  })
})
