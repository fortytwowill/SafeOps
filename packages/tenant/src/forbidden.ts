/**
 * Next.js sends a thrown error's own `digest` to the browser and hides the rest in production.
 * ForbiddenError carries this value so the error screen can tell a refusal from a crash.
 * This file imports nothing, so client code can read it through `@beaconhs/tenant/forbidden`.
 */
export const FORBIDDEN_DIGEST = 'SAFEOPS_FORBIDDEN'
