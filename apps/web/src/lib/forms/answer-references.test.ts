import type { Database } from '@beaconhs/db'
import type { FormSchemaV1 } from '@beaconhs/forms-core'
import { expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))

import { answerReferenceErrors } from './answer-references'

const schema = {
  sections: [
    {
      id: 'crew',
      repeating: true,
      fields: [
        { id: 'worker', type: 'person_picker' },
        { id: 'site', type: 'site_picker' },
      ],
    },
  ],
} as unknown as FormSchemaV1
/** Nobody is active and no location exists any more. */
const tx = { select: () => ({ from: () => ({ where: async () => [] }) }) } as unknown as Database

it('lets a row be removed above someone who left since', async () => {
  const [first, left] = [{ worker: 'first' }, { worker: 'left', site: 'closed' }]
  const check = (rows: object[]) =>
    answerReferenceErrors(tx, 'tenant', schema, { crew: rows }, { crew: [first, left] })
  expect(await check([left])).toEqual([])
  expect(await check([left, { worker: 'other' }])).toEqual([
    { fieldId: 'crew.1.worker', message: 'Selected person is not active in this workspace' },
  ])
  // A location keeps the level its field asked for.
  expect(await check([{ worker: 'left', site: 'left' }])).toHaveLength(1)
})
