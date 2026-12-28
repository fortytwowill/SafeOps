import assert from 'node:assert/strict'
import test from 'node:test'
import { summarizePriorDelivery } from './dispatch'

test('an emptied snapshot remembers its time and does not count as sent', () => {
  const detail = { eventAt: '2026-12-01T10:05:00.000Z' }
  assert.deepEqual(summarizePriorDelivery([{ externalRef: null, status: 'pushed', detail }]), {
    refs: [],
    retryRefs: [],
    complete: false,
    eventAt: detail.eventAt,
  })
})
