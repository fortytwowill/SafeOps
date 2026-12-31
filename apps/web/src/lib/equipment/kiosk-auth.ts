// Exact auth failures returned by the public equipment kiosk actions. A loose
// substring match would also catch rate-limit messages that mention PINs,
// which must not re-lock the tablet.
const KIOSK_AUTH_ERRORS: Record<string, true> = {
  'pin required': true,
  'invalid pin': true,
  'kiosk is not enabled for this tenant': true,
}

export function isKioskAuthError(message: string): boolean {
  const key = message.trim().toLowerCase()
  return Object.hasOwn(KIOSK_AUTH_ERRORS, key) && KIOSK_AUTH_ERRORS[key] === true
}
