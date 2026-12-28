import assert from 'node:assert/strict'
import test from 'node:test'
import { formatIssueBody } from './issue'

/** The body without its code blocks and code spans: what the tracker reads as Markdown. */
function live(body: string): string {
  return body.replace(/^(`{3,})text\n[\s\S]*?\n\1$/gm, '').replace(/`[^`\n]*`/g, '')
}

test('reported text cannot mention people, link issues or add images', () => {
  const text =
    'Hi @octocat see other/repo#1\n```\n@team ![x](https://evil.test/x.png)\n````\n@again'
  const body = formatIssueBody({
    whatHappened: text,
    expected: text,
    notes: text,
    surface: 'Menu` @octocat `',
    pathname: '/a`@octocat`#1',
    appVersion: '1` @octocat `',
  })
  assert.ok(body.includes(text))
  assert.doesNotMatch(live(body), /@|#\d|evil/)
  assert.match(live(body), /## What happened[\s\S]*## Expected[\s\S]*## Notes/)
})
