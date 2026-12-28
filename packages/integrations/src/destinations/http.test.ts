import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'
// @ts-expect-error This package compiles without Bun's types; `bun test` provides the module.
import { mock } from 'bun:test'
import * as sync from '@beaconhs/sync'
import type { DeliverContext, Item } from '../types'

const sent: { url: string; body: string }[] = []
mock.module('@beaconhs/sync', () => ({
  ...sync,
  secureFetch: async (url: string, init: { body: string }) => {
    sent.push({ url, body: init.body })
    return new Response('{}', { status: 200 })
  },
}))

const { httpDestination } = await import('./http')
const { slackDestination } = await import('./slack')

beforeEach(() => {
  sent.length = 0
})

function deliver(config: Record<string, unknown>, body: string, item: Item) {
  return httpDestination.deliver({
    tenantId: 'tenant',
    triggerKey: 'person.updated',
    subjectId: 'subject',
    config: { url: 'https://api.example.com/people', ...config },
    secrets: { authValue: 'Bearer secret' },
    mapping: { body },
    items: [item],
    retryRefs: [],
    priorRefs: [],
    log: () => {},
  } as unknown as DeliverContext)
}

const hostile = 'x","admin":true,"n":"\\ & a=b\n$\''

for (const mode of [{}, { batch: true }, { wholeEvent: true }]) {
  test(`a record value stays inside its JSON string (${JSON.stringify(mode)})`, async () => {
    const result = await deliver(mode, '{"name":"{{name}}","hours":{{hours}}}', {
      name: hostile,
      hours: 7.5,
    })
    assert.equal(result.ok, true)
    const parsed = JSON.parse(sent[0]!.body) as unknown
    const expected = { name: hostile, hours: 7.5 }
    assert.deepEqual(parsed, 'batch' in mode ? [expected] : expected)
  })
}

test('an unquoted token becomes one JSON value', async () => {
  const body = '{"note":"crew: {{crew}}","crew":{{crew}},"name":{{name}},"hours":{{hours}}}'
  await deliver({}, body, { crew: '["a","b"]', name: hostile, hours: 7.5 })
  assert.deepEqual(JSON.parse(sent[0]!.body), {
    note: 'crew: ["a","b"]',
    crew: ['a', 'b'],
    name: hostile,
    hours: 7.5,
  })

  await deliver({ wholeEvent: true }, '{"rows":{{items}},"text":"{{items}}"}', { crew: '["a"]' })
  const items = [{ crew: '["a"]' }]
  assert.deepEqual(JSON.parse(sent[1]!.body), { rows: items, text: JSON.stringify(items) })
})

test('an unquoted token without a value becomes null', async () => {
  await deliver({}, '{"hours":{{hours}},"crew":{{crew}},"note":"{{note}}","name":{{name}}}', {
    hours: null,
    name: '',
  })
  assert.deepEqual(JSON.parse(sent[0]!.body), { hours: null, crew: null, note: '', name: '' })
})

test('a record value stays one field of a form body', async () => {
  await deliver({ contentType: 'application/x-www-form-urlencoded' }, 'name={{name}}&role=user', {
    name: 'x&role=admin',
  })
  assert.deepEqual(
    [...new URLSearchParams(sent[0]!.body)],
    [
      ['name', 'x&role=admin'],
      ['role', 'user'],
    ],
  )
})

test('a record value fills one part of the URL and cannot redirect the request', async () => {
  const url = 'https://{{region}}.example.com/people/{{id}}?q={{id}}'
  await deliver({ url }, '{}', { region: 'eu-1', id: '../admin?a=1#b' })
  assert.equal(
    sent[0]!.url,
    'https://eu-1.example.com/people/..%2Fadmin%3Fa%3D1%23b?q=..%2Fadmin%3Fa%3D1%23b',
  )

  sent.length = 0
  for (const item of [
    { region: 'evil.test/', id: '1' },
    { region: 'evil.test', id: '1' },
    { region: 'eu-1', id: '..' },
  ]) {
    assert.equal((await deliver({ url }, '{}', item)).ok, false)
  }
  assert.equal((await deliver({ url: '{{id}}' }, '{}', { id: 'https://evil.test/' })).ok, false)
  assert.deepEqual(sent, [])
})

test('a record value cannot add blocks to a Slack message', async () => {
  await slackDestination.deliver({
    tenantId: 'tenant',
    triggerKey: 'person.updated',
    subjectId: 'subject',
    config: {},
    secrets: { webhookUrl: 'https://hooks.slack.com/services/a/b/c' },
    mapping: { blocks: '[{"type":"section","text":{"type":"plain_text","text":"{{name}}"}}]' },
    items: [{ name: hostile }],
    retryRefs: [],
    priorRefs: [],
    log: () => {},
  } as unknown as DeliverContext)
  const { blocks } = JSON.parse(sent[0]!.body) as { blocks: { text: { text: string } }[] }
  assert.equal(blocks[0]!.text.text, hostile)
})
