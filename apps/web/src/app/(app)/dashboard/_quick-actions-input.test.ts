import { expect, it } from 'vitest'
import { QuickActionsSchema } from './_quick-actions-input'

const accepts = (href: string) =>
  QuickActionsSchema.safeParse([{ id: 'a', label: 'A', href, iconKey: 'x', tone: 'y' }]).success

it('takes internal paths and http links, not protocol-relative ones', () => {
  for (const href of ['/', '/incidents?tab=open', 'https://example.test/a']) {
    expect(accepts(href)).toBe(true)
  }
  for (const href of ['//evil.test', '/\\evil.test', 'javascript:alert(1)']) {
    expect(accepts(href)).toBe(false)
  }
})
