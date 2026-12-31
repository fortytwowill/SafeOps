import { signOut } from '@beaconhs/auth/client'
import { clearNavHistory } from '@/components/nav-history'
import { getDraftSyncEngine } from './offline-drafts/engine'

/**
 * End the session, and stop push on this device first: notifications for the
 * person leaving must not appear for whoever uses the device next. The push
 * service then reports the endpoint gone and the worker deletes its row.
 * The pages visited go too, because their titles can name people.
 */
export async function signOutOfDevice(): Promise<void> {
  try {
    // Not `serviceWorker.ready`, which never settles when no worker is registered.
    const registration = await navigator.serviceWorker?.getRegistration()
    const subscription = await registration?.pushManager?.getSubscription()
    await subscription?.unsubscribe()
  } catch (error) {
    // Push trouble must not keep someone signed in.
    console.warn('[pwa] push unsubscribe at sign-out failed:', error)
  }
  try {
    // The auth client reports a refused request instead of throwing.
    const result = await signOut()
    if (result?.error) throw new Error(result.error.message ?? 'Sign out failed')
  } catch (error) {
    getDraftSyncEngine().signOutFailed()
    throw error
  }
  clearNavHistory()
}
