import { describe, expect, it } from 'vitest'
import { MONITORING_SCRUBBERS, scrubText } from './monitoring'

const token = '3f9a0c1d2e4b5f60718293a4b5c6d7e8f9012345'

describe('monitoring scrubber', () => {
  it('removes query parameters, rejected values, addresses and link tokens from text', () => {
    expect(
      scrubText('Failed query: insert into "people" values ($1)\nparams: Sam Payne,sam@x.test'),
    ).toBe('Failed query (details removed)')
    expect(scrubText('invalid input syntax for type uuid: "Sam Payne"')).toBe(
      'invalid input syntax for type uuid',
    )
    expect(scrubText('550 no mailbox <sam.payne@example.test>')).toBe('550 no mailbox <[email]>')
    expect(
      scrubText(`GET /verify/person/${token}/skill/9b2f1c3a-0000-4000-8000-000000000000`),
    ).toBe('GET /verify/person/[id]/skill/[id]')
    expect(scrubText(`https://a.test/reset-password?token=${token} failed`)).toBe(
      'https://a.test/reset-password failed',
    )
  })

  it('keeps what an operator needs to find the fault', () => {
    for (const text of [
      'GET /hazard-assessments/custom-fields',
      'Cannot read properties of undefined (reading "id")',
      'Is this a question? Yes.',
      'connect ECONNREFUSED 127.0.0.1:6379',
    ])
      expect(scrubText(text)).toBe(text)
  })

  it('cleans the whole event but not its source positions', () => {
    const frames = [{ filename: `/_next/static/chunks/${token}.js`, lineno: 3 }]
    const live: Record<string, unknown> = {}
    live.self = live
    const event = MONITORING_SCRUBBERS.beforeSend({
      event_id: token,
      transaction: `/verify/${token}`,
      request: { url: `https://a.test/verify/${token}?x=1` },
      contexts: { nextjs: { request_path: `/api/attachments/${token}?cap=secret` } },
      exception: {
        values: [
          { type: 'Error', value: 'Failed query: select\nparams: secret', stacktrace: { frames } },
        ],
      },
      sdkProcessingMetadata: live,
    })
    expect(event.event_id).toBe(token)
    expect(event.transaction).toBe('/verify/[id]')
    expect(event.request.url).toBe('https://a.test/verify/[id]')
    expect(event.contexts.nextjs.request_path).toBe('/api/attachments/[id]')
    expect(event.exception.values[0]!.value).toBe('Failed query (details removed)')
    expect(event.exception.values[0]!.stacktrace.frames).toEqual(frames)
  })

  it('drops console lines and cleans the other breadcrumbs', () => {
    const { beforeBreadcrumb } = MONITORING_SCRUBBERS
    expect(beforeBreadcrumb({ category: 'console', message: 'Sam Payne' })).toBeNull()
    expect(beforeBreadcrumb({ category: 'fetch', data: { url: `/verify/${token}` } })).toEqual({
      category: 'fetch',
      data: { url: '/verify/[id]' },
    })
  })
})
