import { expect, it, vi } from 'vitest'

const enqueuePdf = vi.hoisted(() => vi.fn())
vi.mock('server-only', () => ({}))
vi.mock('@beaconhs/jobs', async (original) => ({
  ...(await original<typeof import('@beaconhs/jobs')>()),
  enqueuePdf,
}))
vi.mock('@/lib/pdf-templates', () => ({
  resolveSubjectDefaultPdfTemplate: async () => ({
    compiledHtml: '<p>{{note}}</p>',
    paperSize: 'letter',
    orientation: 'portrait',
    marginMm: 14,
    headerHtml: '{{note}}',
    footerHtml: '{{note}} {{page}} / {{pages}}',
  }),
}))

import { createFormFlowAdapter } from './form-flow-adapter'

it('escapes an answer in the header and footer of a PDF a flow stores', async () => {
  const adapter = createFormFlowAdapter({ tenantId: 't' } as never, 'response')
  await adapter.handleExtraAction!({ action: 'export_pdf' }, {
    values: { note: '&lt;b&gt;big&lt;/b&gt;' },
  } as never)
  const job = enqueuePdf.mock.calls[0]![0]
  expect(job).toMatchObject({ kind: 'template_pdf', entityType: 'form_response' })
  expect(job.headerHtml).not.toContain('<b>')
  expect(job.footerHtml).not.toContain('<b>')
  expect(job.footerHtml).toContain('{{page}} / {{pages}}')
})
