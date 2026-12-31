import { expect, it } from 'vitest'
import { MODULE_FLOW_PROFILES } from './module-profiles'

// execute-flow-plan.ts runs these itself; anything else needs a form adapter.
const GENERIC = new Set([
  'send_email',
  'notify_role',
  'create_capa',
  'create_incident',
  'set_field',
  'flag_non_compliant',
  'webhook',
])

it('offers module flows only the actions a module can run', () => {
  const offered = Object.values(MODULE_FLOW_PROFILES).flatMap((profile) => profile.actions)
  expect(offered.filter((action) => !GENERIC.has(action))).toEqual([])
})
