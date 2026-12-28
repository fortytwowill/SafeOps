import assert from 'node:assert/strict'
import test from 'node:test'
import { createMemoryIssuePublisher } from './memory'
import { createFeedbackTools } from './tools'

test('submit_issue publishes only the configured labels', async () => {
  const publisher = createMemoryIssuePublisher()
  const tools = createFeedbackTools({
    context: { pathname: '/incidents' },
    publisher,
    defaultLabels: ['feedback'],
  })
  await tools.submit_issue!.execute!(
    { title: 'Save fails', whatHappened: 'Nothing happens', labels: ['Jane Doe', 'urgent'] },
    { toolCallId: 'call', messages: [], context: undefined },
  )
  assert.deepEqual(publisher.records[0]!.labels, ['feedback'])
})
