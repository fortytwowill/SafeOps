import 'server-only'

import { safeDbErrorMessage } from '@beaconhs/db'

/** The reason a card failed, for its reader. A database error holds SQL, so it goes to the log. */
export function cardErrorMessage(error: unknown, fallback = 'Could not run this card.'): string {
  const message = safeDbErrorMessage(error, fallback)
  if (message === fallback) console.error('[insights] card failed', error)
  return message
}
