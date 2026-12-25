import { beforeEach, describe, expect, it, vi } from 'vitest'
import sharp from 'sharp'
import type { RequestContext } from '@beaconhs/tenant'

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  rate: vi.fn(),
  destination: vi.fn(),
  build: vi.fn(),
  enqueue: vi.fn(),
  audit: vi.fn(),
  identity: vi.fn(),
}))
vi.mock('@/lib/auth', () => ({ getRequestContext: mocks.auth }))
vi.mock('@beaconhs/jobs/rate-limit', () => ({ consumeRateLimit: mocks.rate }))
vi.mock('@beaconhs/jobs', () => ({ enqueueEmail: mocks.enqueue }))
vi.mock('@beaconhs/db', () => ({
  db: {
    select: () => ({
      from: () => ({ where: () => ({ limit: async () => [{ name: 'Acme Construction' }] }) }),
    }),
  },
}))
vi.mock('@/lib/email-sender', () => ({ actingUserEmailIdentity: mocks.identity }))
vi.mock('@/lib/audit', () => ({ recordAudit: mocks.audit }))
vi.mock('@/lib/app-version', () => ({ appVersion: () => '1.2.3' }))
vi.mock('@/lib/bug-report', () => ({
  bugReportDestination: mocks.destination,
  buildBugReportEmail: mocks.build,
}))
import { POST } from './route'

const PNG_LIMIT = 5 * 1024 * 1024
const GIF_1X1 = Buffer.from(
  '47494638396101000100800000000000ffffff21f90401000000002c00000000010001000002024401003b',
  'hex',
)

function form(fields: Record<string, string | File>, headers: Record<string, string> = {}) {
  const body = new FormData()
  for (const [name, value] of Object.entries(fields)) body.set(name, value)
  return new Request('https://app.example.test/api/bug-reports', {
    method: 'POST',
    headers: { 'sec-fetch-site': 'same-origin', ...headers },
    body,
  })
}

function base(description = 'Save button does nothing') {
  return { description, pathname: '/incidents/new', viewport: '1280x800' }
}

beforeEach(() => {
  vi.stubEnv('APP_URL', 'https://app.example.test')
  mocks.auth.mockReset().mockResolvedValue({
    userId: 'peter',
    tenantId: 'tenant-1',
    locale: 'en',
    defaultLocale: 'en',
    isSuperAdmin: false,
    permissions: new Set(['feedback.use']),
    membership: { displayName: 'Peter' },
    impersonation: null,
  } as unknown as RequestContext)
  mocks.rate.mockReset().mockResolvedValue({ allowed: true, resetAt: new Date(Date.now() + 1000) })
  mocks.destination.mockReset().mockResolvedValue('bugs@example.test')
  mocks.build.mockReset().mockReturnValue({ subject: 'S', text: 'T', html: 'H' })
  mocks.enqueue.mockReset().mockResolvedValue(undefined)
  mocks.audit.mockReset().mockResolvedValue(undefined)
  mocks.identity
    .mockReset()
    .mockResolvedValue({ senderName: 'Peter', replyTo: 'peter@example.test' })
})

describe('bug report gate', () => {
  it('refuses cross-site, unauthenticated, unpermitted and unconfigured requests', async () => {
    expect((await POST(form(base(), { 'sec-fetch-site': 'cross-site' }))).status).toBe(403)

    mocks.auth.mockResolvedValueOnce(null)
    expect((await POST(form(base()))).status).toBe(401)

    mocks.auth.mockResolvedValueOnce({
      userId: 'peter',
      tenantId: 'tenant-1',
      permissions: new Set(),
    } as unknown as RequestContext)
    expect((await POST(form(base()))).status).toBe(403)

    mocks.destination.mockResolvedValueOnce(null)
    const unavailable = await POST(form(base()))
    expect(unavailable.status).toBe(503)
    expect(await unavailable.json()).toEqual({ error: 'unavailable' })

    mocks.rate.mockResolvedValueOnce({ allowed: false, resetAt: new Date(Date.now() + 90_000) })
    const limited = await POST(form(base()))
    expect(limited.status).toBe(429)
    expect(limited.headers.get('Retry-After')).toBe('90')
    expect(await limited.json()).toEqual({ error: 'rate_limited' })

    expect(mocks.enqueue).not.toHaveBeenCalled()
  })

  it('answers 503 when the rate limiter is unreachable', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    mocks.rate.mockRejectedValueOnce(new Error('redis down'))
    expect((await POST(form(base()))).status).toBe(503)
    expect(mocks.enqueue).not.toHaveBeenCalled()
  })

  it('keys the rate limit on the tenant and the acting user', async () => {
    await POST(form(base()))
    expect(mocks.rate).toHaveBeenCalledWith({
      key: 'bug-report:tenant-1:peter',
      limit: 5,
      windowSeconds: 600,
    })
  })
})

describe('bug report delivery', () => {
  it('queues a text-only report to the operator with the reporter as Reply-To', async () => {
    const res = await POST(form({ ...base('  Save button does nothing  ') }))
    expect(res.status).toBe(201)
    expect(res.headers.get('Cache-Control')).toBe('no-store')

    expect(mocks.build).toHaveBeenCalledWith(
      expect.objectContaining({
        description: 'Save button does nothing',
        pathname: '/incidents/new',
        viewport: '1280x800',
        tenantName: 'Acme Construction',
        reporterName: 'Peter',
        reporterEmail: 'peter@example.test',
        hasScreenshot: false,
      }),
    )
    expect(mocks.enqueue).toHaveBeenCalledTimes(1)
    const [data, options] = mocks.enqueue.mock.calls[0]!
    expect(data).toEqual({
      to: 'bugs@example.test',
      subject: 'S',
      text: 'T',
      html: 'H',
      senderName: 'Peter',
      replyTo: 'peter@example.test',
      meta: { category: 'bug_report', userId: 'peter' },
    })
    expect(options).toEqual({ removeOnComplete: true, removeOnFail: { age: 86_400 } })
    expect(mocks.audit).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ entityType: 'bug_report', action: 'send' }),
    )
  })

  it('re-encodes nothing for a small PNG and attaches it under a server-chosen name', async () => {
    const bytes = await sharp({
      create: { width: 4, height: 4, channels: 3, background: '#f00' },
    })
      .png()
      .toBuffer()
    const res = await POST(
      form({ ...base(), screenshot: new File([bytes], '../../evil.png', { type: 'image/png' }) }),
    )
    expect(res.status).toBe(201)
    expect(mocks.enqueue.mock.calls[0]![0].attachments).toEqual([
      {
        filename: 'screenshot.png',
        contentType: 'image/png',
        content: bytes.toString('base64'),
      },
    ])
    expect(mocks.build).toHaveBeenCalledWith(expect.objectContaining({ hasScreenshot: true }))
  })

  it('uses the actor identity while impersonating', async () => {
    mocks.auth.mockResolvedValueOnce({
      userId: 'target',
      tenantId: 'tenant-1',
      locale: 'en',
      defaultLocale: 'en',
      permissions: new Set(['feedback.use']),
      membership: { displayName: 'Target User' },
      impersonation: {
        actor: { userId: 'real-admin', name: 'Real Admin', email: 'admin@example.test' },
      },
    } as unknown as RequestContext)
    const res = await POST(form(base()))
    expect(res.status).toBe(201)
    expect(mocks.rate).toHaveBeenCalledWith(
      expect.objectContaining({ key: 'bug-report:tenant-1:real-admin' }),
    )
    const data = mocks.enqueue.mock.calls[0]![0]
    expect(data.senderName).toBe('Real Admin')
    expect(data.replyTo).toBe('admin@example.test')
    expect(mocks.build).toHaveBeenCalledWith(
      expect.objectContaining({ impersonating: 'Target User' }),
    )
  })
})

describe('screenshot checks', () => {
  it('rejects bytes that are not really the declared image', async () => {
    const cases = [
      new File([Buffer.from('not an image')], 'a.png', { type: 'image/png' }),
      new File(
        [
          Buffer.concat([
            Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
            Buffer.from('garbage garbage garbage'),
          ]),
        ],
        'b.png',
        { type: 'image/png' },
      ),
      new File([GIF_1X1], 'c.gif', { type: 'image/gif' }),
    ]
    for (const screenshot of cases) {
      const res = await POST(form({ ...base(), screenshot }))
      expect(res.status).toBe(400)
      expect(await res.json()).toEqual({ error: 'screenshot_type' })
    }
    expect(mocks.enqueue).not.toHaveBeenCalled()
  })

  it('caps the screenshot at 5 MiB and the whole request at the envelope limit', async () => {
    const over = new File([Buffer.alloc(PNG_LIMIT + 1)], 'big.png', { type: 'image/png' })
    const overRes = await POST(form({ ...base(), screenshot: over }))
    expect(overRes.status).toBe(413)
    expect(await overRes.json()).toEqual({ error: 'screenshot_too_large' })

    const huge = new File([Buffer.alloc(6 * 1024 * 1024)], 'huge.png', { type: 'image/png' })
    const hugeRes = await POST(form({ ...base(), screenshot: huge }))
    expect(hugeRes.status).toBe(413)
    expect(await hugeRes.json()).toEqual({ error: 'too_large' })
    expect(mocks.enqueue).not.toHaveBeenCalled()
  })

  it('ignores an empty screenshot field', async () => {
    const res = await POST(
      form({ ...base(), screenshot: new File([], 'empty.png', { type: 'image/png' }) }),
    )
    expect(res.status).toBe(201)
    expect(mocks.enqueue.mock.calls[0]![0]).not.toHaveProperty('attachments')
  })
})

describe('request validation', () => {
  it('refuses empty, whitespace-only and over-long descriptions', async () => {
    for (const description of ['   ', 'x'.repeat(4_001)]) {
      const res = await POST(form(base(description)))
      expect(res.status).toBe(400)
      expect(await res.json()).toEqual({ error: 'invalid' })
    }
    expect(mocks.enqueue).not.toHaveBeenCalled()
  })

  it('refuses a JSON body', async () => {
    const res = await POST(
      new Request('https://app.example.test/api/bug-reports', {
        method: 'POST',
        headers: { 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' },
        body: JSON.stringify(base()),
      }),
    )
    expect(res.status).toBe(415)
  })
})
