import { createSystemTranslator } from '@beaconhs/i18n/messages'
import { describe, expect, it } from 'vitest'
import type { FormField } from './schema'
import { validateFieldValue, validateResponse } from './validator'

function field(extra: Partial<FormField> = {}): FormField {
  return { id: 'score', type: 'number', label: { en: 'Score' }, ...extra }
}

describe('validator messages in the reader language', () => {
  it('interpolates French validation messages through a supplied translator', () => {
    const t = createSystemTranslator('fr')
    expect(validateFieldValue(field({ validation: { min: 3 } }), 1, 'submit', t)).toBe(
      'Doit être supérieur ou égal à 3',
    )
    expect(validateFieldValue(field({ required: true }), null, 'submit', t)).toBe('Obligatoire')
  })

  it('translates Spanish structural errors too', () => {
    const t = createSystemTranslator('es')
    expect(
      validateResponse(
        { schemaVersion: 1, title: { en: 'Test' }, sections: [], workflow: { steps: [] } },
        { stray: 'x' },
        'submit',
        t,
      ),
    ).toEqual([{ fieldId: 'stray', message: 'Campo de respuesta desconocido' }])
  })
})
