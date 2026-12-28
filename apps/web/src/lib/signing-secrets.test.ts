import { randomUUID } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RequestContext } from '@beaconhs/tenant'
vi.mock('server-only', () => ({}))

const id = randomUUID()
const ctx = { userId: id, tenantId: id } as RequestContext

/** Everything that signs, seals or hashes with a configured secret. */
const USES: Record<string, () => unknown> = {
  'attachment links': async () => (await import('./attachment-url')).attachmentUrl(id),
  'assistant proposals': async () =>
    (await import('./assistant/proposals')).signProposal('create_incident', {}, ctx),
  'document editor tokens': async () =>
    (await import('./wopi')).mintWopiToken(
      {} as Parameters<typeof import('./wopi').mintWopiToken>[0],
    ),
  'internal event requests': async () =>
    (await import('@beaconhs/events/internal-auth')).signDomainEventRequest(id, '0'),
  'stored provider secrets': async () => (await import('@beaconhs/crypto')).sealSecret('value'),
  'kiosk PINs': async () => (await import('@beaconhs/db')).hashKioskPin('482173'),
  'invitation links': async () =>
    (await import('@beaconhs/auth/invites')).createInviteGrant({
      membershipId: id,
      tenantId: id,
      userId: id,
      invitedAt: new Date(),
    }),
  sessions: async () => (await import('@beaconhs/auth/server')).getAuth(),
}

beforeEach(() => vi.resetModules())
afterEach(() => vi.unstubAllEnvs())

describe.each(Object.entries(USES))('%s', (_name, use) => {
  it.each(['development', 'production', 'staging', undefined])(
    'need a configured secret when NODE_ENV is %s',
    async (environment) => {
      vi.stubEnv('NODE_ENV', environment)
      vi.stubEnv('BETTER_AUTH_SECRET', undefined)
      vi.stubEnv('ATTACHMENT_CAPABILITY_SECRET', undefined)
      await expect(use()).rejects.toThrow(/_SECRET/)
    },
  )

  it('accept the old .env.example placeholders in development only', async () => {
    vi.stubEnv('NODE_ENV', 'development')
    vi.stubEnv('BETTER_AUTH_SECRET', 'change-me-to-a-long-random-string')
    vi.stubEnv('ATTACHMENT_CAPABILITY_SECRET', 'change-me-to-a-separate-long-random-string')
    await expect(use()).resolves.toBeTruthy()
    vi.resetModules()
    vi.stubEnv('NODE_ENV', 'production')
    await expect(use()).rejects.toThrow('public placeholder')
  })
})
