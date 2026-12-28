// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { NextIntlClientProvider } from 'next-intl'
import { expect, it, vi } from 'vitest'
import messages from '../../../../../../../packages/i18n/src/messages/en.json'

const paged = vi.hoisted(() => ({ preview: vi.fn(async (_html: string) => ({ total: 1 })) }))
vi.mock('pagedjs', () => ({
  Previewer: class {
    preview = paged.preview
  },
}))
vi.mock('./_actions', () => ({
  loadPdfPreviewData: async () => ({
    values: {
      body: '<p style="color:red">Rich</p><script src="https://attacker.test/x.js"></script><img src=x onerror="alert(1)">',
    },
    sampleRef: 'R-1',
  }),
}))

import PagedPreview from './_paged-preview.client'

it('gives Paged.js no script from a record value, and keeps its formatting', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const root = createRoot(document.body.appendChild(document.createElement('div')))
  await act(async () => {
    root.render(
      <NextIntlClientProvider locale="en" timeZone="America/Toronto" messages={messages}>
        <PagedPreview
          templateId="t"
          html="<h1>Record</h1>{{{body}}}"
          mergeFields={[]}
          collections={[]}
          paperSize="letter"
          orientation="portrait"
          marginMm={16}
          headerHtml=""
          footerHtml=""
        />
      </NextIntlClientProvider>,
    )
  })
  await act(() => vi.waitFor(() => expect(paged.preview.mock.lastCall?.[0]).toContain('Rich')))
  const html = paged.preview.mock.lastCall![0]
  expect(html).toContain('<h1>Record</h1>')
  expect(html).toContain('color:red')
  expect(html).not.toMatch(/<script|onerror/)
  await act(async () => root.unmount())
})
