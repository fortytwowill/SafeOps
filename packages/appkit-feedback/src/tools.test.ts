import assert from 'node:assert/strict'
import test from 'node:test'
import { createFeedbackTools } from './tools'

const context = { pathname: '/incidents' }
const call = { toolCallId: 'call', messages: [], context: undefined }

test('submit_issue hides the text of a publisher failure', async () => {
  const tools = createFeedbackTools({
    context,
    publisher: {
      create: async () => {
        throw new Error('GitHub 401: Bad credentials')
      },
    },
  })
  const result = await tools.submit_issue!.execute!(
    { title: 'Save fails', whatHappened: 'Nothing happens' },
    call,
  )
  assert.equal(result.kind, 'unavailable')
  assert.doesNotMatch(result.message, /GitHub 401|credentials/)
})
