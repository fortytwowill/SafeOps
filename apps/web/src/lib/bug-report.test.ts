import { beforeEach, describe, expect, it, vi } from 'vitest'
import { sealSecret } from '@beaconhs/crypto'

const mocks = vi.hoisted(() => ({ platform: vi.fn() }))
vi.mock('./email-config', () => ({ getPlatformEmailRaw: mocks.platform }))
import { buildBugReportEmail, bugReportDestination } from './bug-report'

const base = {
  description: 'Save button does nothing',
  pathname: '/incidents/new',
  userAgent: 'UA/1.0',
  reporterName: 'Ana',
  reporterEmail: 'ana@example.test',
  tenantName: 'Acme',
  tenantId: 'tenant-1',
  locale: 'en',
  baseUrl: 'https://app.example.test',
  version: '1.2.3',
  hasScreenshot: false,
}

beforeEach(() => {
  mocks.platform.mockReset().mockResolvedValue({})
  vi.stubEnv('BUG_REPORT_EMAIL', undefined)
})

describe('buildBugReportEmail', () => {
  it('escapes the description in HTML but keeps it verbatim in text', () => {
    const description = '<img src=x onerror=alert(1)>'
    const email = buildBugReportEmail({ ...base, description })
    expect(email.html).toContain('&lt;img')
    expect(email.html).not.toContain('<img')
    expect(email.text.startsWith(description)).toBe(true)
  })

  it('uses the first non-blank line as the subject summary', () => {
    const email = buildBugReportEmail({ ...base, description: '\n\n  First line  \nsecond' })
    expect(email.subject).toBe('SafeOps bug report: First line')
  })

  it('shortens a long first line to 79 characters plus an ellipsis', () => {
    const email = buildBugReportEmail({ ...base, description: 'x'.repeat(200) })
    expect(email.subject.endsWith('…')).toBe(true)
    expect(email.subject.slice('SafeOps bug report: '.length)).toHaveLength(80)
  })

  it('lists the impersonation row only when an actor is passed', () => {
    expect(buildBugReportEmail(base).text).not.toContain('Impersonating:')
    const email = buildBugReportEmail({ ...base, impersonating: 'Real Admin' })
    expect(email.text).toContain('Impersonating: Real Admin')
  })
})

describe('bugReportDestination', () => {
  it('is off without BUG_REPORT_EMAIL and never reads the platform email config', async () => {
    expect(await bugReportDestination()).toBeNull()
    expect(mocks.platform).not.toHaveBeenCalled()
  })

  it('is off for an invalid address', async () => {
    vi.stubEnv('BUG_REPORT_EMAIL', 'not-an-email')
    expect(await bugReportDestination()).toBeNull()
  })

  it('is off when no provider is configured', async () => {
    vi.stubEnv('BUG_REPORT_EMAIL', 'bugs@example.test')
    expect(await bugReportDestination()).toBeNull()
  })

  it('is off under the platform kill switch', async () => {
    vi.stubEnv('BUG_REPORT_EMAIL', 'bugs@example.test')
    mocks.platform.mockResolvedValue({ mode: 'disabled' })
    expect(await bugReportDestination()).toBeNull()
  })

  it('returns the trimmed address when a platform provider is enabled', async () => {
    vi.stubEnv('BETTER_AUTH_SECRET', 'x'.repeat(32))
    const sealed = sealSecret('re_test')
    vi.stubEnv('BUG_REPORT_EMAIL', '  bugs@example.test  ')
    mocks.platform.mockResolvedValue({
      enabled: true,
      provider: 'resend',
      fromEmail: 'noreply@example.test',
      keyCiphertext: sealed.ciphertext,
      keyNonce: sealed.nonce,
    })
    expect(await bugReportDestination()).toBe('bugs@example.test')
  })
})
