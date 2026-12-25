import assert from 'node:assert/strict'
import test from 'node:test'
import { renderTemplate } from './transform'

test('renders placeholders and chained operations as before', () => {
  const row = { a: ' x ', b: { c: 'y' } }
  assert.equal(renderTemplate('{{ a | trim | upper }}-{{b.c|suffix:!}}', row), 'X-y!')
  assert.equal(renderTemplate('{{a}{{ b.c }} {{}} {{  }}| {{open', row), '{{a}y {{}} | {{open')
  assert.equal(renderTemplate('{{{b.c}} {{x|default:{}}', row), ' {')
})

test('rejects values that chained replacements would blow up', () => {
  const template = `{{x|default:a${'|replace:a:aaaaaaaaaa'.repeat(12)}}}`
  assert.throws(() => renderTemplate(template, {}), /output is longer/)
})

test('rejects long operation chains, repeated expansion and oversized templates', () => {
  assert.throws(() => renderTemplate(`{{x${'|trim'.repeat(21)}}}`, {}), /operations/)
  assert.throws(
    () => renderTemplate('{{x}}'.repeat(11), { x: 'a'.repeat(100_000) }),
    /output is longer/,
  )
  assert.throws(() => renderTemplate('a'.repeat(64_001), {}), /Template is longer/)
})

test('an unclosed placeholder is scanned once', { timeout: 2000 }, () => {
  for (const template of [`{{${' '.repeat(3_000)}`, '{{'.repeat(30_000)]) {
    const started = performance.now()
    assert.equal(renderTemplate(template, {}), template)
    assert.ok(performance.now() - started < 500)
  }
})
