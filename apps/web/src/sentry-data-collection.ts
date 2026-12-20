import type { BrowserOptions } from '@sentry/nextjs'

// Sentry 11 collects user info, cookies, headers, bodies and query strings by
// default and no longer has `sendDefaultPii`. Tenant data must never leave the
// platform, so every category is switched off explicitly.
export const NO_PII_DATA_COLLECTION: NonNullable<BrowserOptions['dataCollection']> = {
  userInfo: false,
  cookies: false,
  httpHeaders: false,
  httpBodies: [],
  urlQueryParams: false,
  genAI: { inputs: false, outputs: false },
}
