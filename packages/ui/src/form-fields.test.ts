import { MantineProvider } from '@mantine/core'
import { createElement as h, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { Button } from './button'
import { Input } from './input'
import { Textarea } from './textarea'

function render(node: ReactNode): string {
  return renderToStaticMarkup(
    h(MantineProvider, { withCssVariables: false, children: node }),
  ).replace(/<style[^>]*>.*?<\/style>/g, '')
}

describe('Mantine-backed form fields keep native behaviour', () => {
  it('submits a form unless a type says otherwise', () => {
    expect(render(h(Button, null, 'Save'))).toContain('type="submit"')
    expect(render(h(Button, { type: 'button' }, 'Close'))).toContain('type="button"')
  })

  it('turns an asChild button into the child itself', () => {
    const link = h('a', { href: '/people' }, 'People')
    const html = render(h(Button, { asChild: true, variant: 'outline' }, link))
    expect(html).toMatch(/^<a [^>]*href="\/people"/)
    expect(html).toContain('People')
    expect(html).not.toContain('<button')
    expect(html).not.toContain('type=')
  })

  it('follows an asChild link that arrives from a server component as a lazy reference', () => {
    const value = h('a', { href: '/people' }, 'People')
    const payload = { status: 'fulfilled', value, then: () => undefined }
    const lazy = { $$typeof: Symbol.for('react.lazy'), _payload: payload }
    const html = render(h(Button, { asChild: true }, lazy as unknown as ReactNode))
    expect(html).toMatch(/^<a [^>]*href="\/people"/)
  })

  it('keeps a field a bare element, so parent spacing still reaches it', () => {
    expect(render(h(Input, { id: 'name' }))).toMatch(/^<input [^>]*>$/)
    expect(render(h(Textarea, { rows: 6 }))).toMatch(/^<textarea [^>]*rows="6"/)
  })
})
