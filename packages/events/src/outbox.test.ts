import { expect, it } from 'vitest'
import { domainEventPayloadsEqual } from './outbox'

const base = {
  kind: 'module_flow' as const,
  subjectId: 'a',
  moduleKey: 'm',
  event: 'on_submit' as const,
  actor: { userId: 'u', membershipId: null, personId: null, timezone: 'UTC' },
}

it('treats undefined object members as omitted by JSONB', () => {
  expect(
    domainEventPayloadsEqual(
      { web: base },
      { web: { ...base, optional: undefined } as typeof base },
    ),
  ).toBe(true)
})
