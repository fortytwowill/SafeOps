import { MantineProvider } from '@mantine/core'
import { createElement as h, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { Alert } from './alert'
import { Card } from './card'
import { EmptyState } from './empty-state'

function render(node: ReactNode): string {
  return renderToStaticMarkup(
    h(MantineProvider, { withCssVariables: false, children: node }),
  ).replace(/<style[^>]*>.*?<\/style>/g, '')
}

describe('Mantine-backed display components keep their semantics', () => {
  it('makes a card with an action a keyboard button, and only that card', () => {
    const clickable = render(h(Card, { onClick: () => {} }, 'Open'))
    expect(clickable).toContain('role="button"')
    expect(clickable).toContain('tabindex="0"')

    const still = render(h(Card, null, 'Read'))
    expect(still).not.toContain('role=')
    expect(still).not.toContain('tabindex=')
  })

  it('announces an alert', () => {
    expect(render(h(Alert, { variant: 'destructive' }, 'Failed'))).toContain('role="alert"')
  })

  it('titles an empty state with a heading', () => {
    expect(render(h(EmptyState, { title: 'No records' }))).toMatch(/<h3[^>]*>No records<\/h3>/)
  })
})
