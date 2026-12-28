import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const calls = vi.hoisted(() => [] as string[])
vi.mock('@beaconhs/auth/client', () => ({ signOut: async () => void calls.push('signOut') }))
import { signOutOfDevice } from './sign-out'

function device(getRegistration?: () => Promise<unknown>) {
  vi.stubGlobal('navigator', getRegistration ? { serviceWorker: { getRegistration } } : {})
}
beforeEach(() => void calls.splice(0))
afterEach(() => vi.unstubAllGlobals())

it('unsubscribes the device before ending the session', async () => {
  const unsubscribe = async () => void calls.push('unsubscribe')
  device(async () => ({ pushManager: { getSubscription: async () => ({ unsubscribe }) } }))
  await signOutOfDevice()
  expect(calls).toEqual(['unsubscribe', 'signOut'])
})

it('still signs out without push support, a worker, a subscription, or when push fails', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  device()
  await signOutOfDevice()
  device(async () => undefined)
  await signOutOfDevice()
  device(async () => ({ pushManager: { getSubscription: async () => null } }))
  await signOutOfDevice()
  device(async () => Promise.reject(new Error('blocked')))
  await signOutOfDevice()
  expect(calls).toEqual(['signOut', 'signOut', 'signOut', 'signOut'])
})
