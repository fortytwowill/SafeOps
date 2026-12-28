import type { RequestContext } from '@beaconhs/tenant'

const VIEWING_AS_ERROR =
  'You are viewing as another user. Exit that session first: only the person can sign, acknowledge or complete this.'

/** An administrator viewing as a member must never sign or attest in that member's name. */
export function attestationBlock(ctx: RequestContext): string | null {
  return ctx.impersonation ? VIEWING_AS_ERROR : null
}

export function assertOwnAttestation(ctx: RequestContext): void {
  const blocked = attestationBlock(ctx)
  if (blocked) throw new Error(blocked)
}
