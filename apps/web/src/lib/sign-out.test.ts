import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const calls = vi.hoisted(() => [] as string[])
const session = vi.hoisted(() => ({ signOut: async (): Promise<unknown> => undefined }))
vi.mock('@beaconhs/auth/client', () => ({ signOut: () => session.signOut() }))
vi.mock('./offline-drafts/engine', () => ({
  getDraftSyncEngine: () => ({ signOutFailed: () => void calls.push('keep drafts') }),
}))
import { signOutOfDevice } from './sign-out'

function device(getRegistration?: () => Promise<unknown>) {
  vi.stubGlobal('navigator', getRegistration ? { serviceWorker: { getRegistration } } : {})
}
beforeEach(() => {
  calls.length = 0
  session.signOut = async () => void calls.push('signOut')
})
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

it('keeps drafts on the device again when the session could not be ended', async () => {
  device()
  session.signOut = async () => Promise.reject(new Error('Failed to fetch'))
  await expect(signOutOfDevice()).rejects.toThrow('Failed to fetch')
  expect(calls).toEqual(['keep drafts'])
})

it('treats a refused sign-out answer as a failure', async () => {
  device()
  session.signOut = async () => ({ error: { message: 'Forbidden' } })
  await expect(signOutOfDevice()).rejects.toThrow('Forbidden')
  expect(calls).toEqual(['keep drafts'])
})
