import assert from 'node:assert/strict'
import test from 'node:test'
import { createMemoryIssuePublisher } from './memory'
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

test('resolve_as_guidance keeps only links that a search in this turn returned', async () => {
  const article = { id: 'nav', title: 'Navigation', url: '/help/nav' }
  const issue = { id: '7', title: 'Save fails', url: 'https://github.com/o/r/issues/7' }
  const tools = createFeedbackTools({
    context: { pathname: '/incidents' },
    knowledge: { search: async () => [article], read: async () => null },
    publisher: {
      create: async () => assert.fail('must not file'),
      searchOpen: async () => [issue],
    },
  })
  const call = { toolCallId: 'call', messages: [], context: undefined }
  await tools.search_help!.execute!({ query: 'menu' }, call)
  await tools.search_existing_issues!.execute!({ query: 'save' }, call)
  const result = await tools.resolve_as_guidance!.execute!(
    {
      title: 'Help',
      explanation: 'See the article.',
      help: [
        { id: 'nav', title: 'Sign in again', url: 'https://phish.example/login' },
        { id: 'x', title: 'Sign in again', url: '/help/nav' },
        { id: '7', title: 'Save fails', url: issue.url },
      ],
    },
    call,
  )
  assert.deepEqual(result.help, [article, issue])
})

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
