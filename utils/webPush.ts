import {
  getFunctions,
  httpsCallable,
  connectFunctionsEmulator,
} from 'firebase/functions'
import { auth } from './firebase'

export type PushEventTime = {
  at: number
  kind: 'stats' | 'evening' | 'supplement' | 'journal' | 'rest'
}
const preference = 'rep-counter-push-user'
let functions: ReturnType<typeof getFunctions> | undefined

async function call(
  action: string,
  subscription?: PushSubscription,
  events?: PushEventTime[],
) {
  if (!functions) {
    functions = getFunctions(auth.app)
    if (process.env.EXPO_PUBLIC_USE_FIREBASE_EMULATOR === 'true')
      connectFunctionsEmulator(functions, '127.0.0.1', 5001)
  }
  const result = await httpsCallable<unknown, string>(
    functions,
    'webPush',
  )({
    action,
    subscription: subscription?.toJSON(),
    events,
  })
  return result.data
}

export function pushSupport() {
  const ios =
    /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  if (
    ios &&
    !(navigator as Navigator & { standalone?: boolean }).standalone &&
    !window.matchMedia('(display-mode: standalone)').matches
  )
    return 'On iOS 16.4 or later, use Share → Add to Home Screen, then open Rep Counter from its icon.'
  if (
    !window.isSecureContext ||
    !('serviceWorker' in navigator) ||
    !('PushManager' in window) ||
    !('Notification' in window)
  )
    return 'Web Push is unavailable in this browser.'
  if (Notification.permission === 'denied')
    return 'Notifications are blocked. Allow them in your device settings.'
  return ''
}

export function optedIn(uid?: string) {
  return !!uid && localStorage.getItem(preference) === uid
}

export async function enablePush(uid: string) {
  // iOS requires this permission prompt to run directly in the tap handler.
  if ((await Notification.requestPermission()) !== 'granted')
    throw new Error('Permission not granted')
  const key = await call('key')
  if (auth.currentUser?.uid !== uid) throw new Error('Account changed')
  const registration = await navigator.serviceWorker.ready
  const subscription = await registration.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: Uint8Array.from(
      atob(key.replace(/-/g, '+').replace(/_/g, '/')),
      (c) => c.charCodeAt(0),
    ),
  })
  try {
    await call('enable', subscription)
    if (auth.currentUser?.uid !== uid) throw new Error('Account changed')
    localStorage.setItem(preference, uid)
    window.dispatchEvent(new Event('push-enabled'))
  } catch (error) {
    await subscription.unsubscribe()
    throw error
  }
}

export async function disablePush() {
  if (!localStorage.getItem(preference)) return
  const registration = await navigator.serviceWorker?.getRegistration()
  const subscription = await registration?.pushManager.getSubscription()
  if (subscription) {
    const removed = await subscription.unsubscribe().catch(() => false)
    try {
      await call('disable', subscription)
    } catch (error) {
      if (!removed) throw error
    }
  }
  localStorage.removeItem(preference)
  lastDaily = ''
}

// Serialize changes per channel so a slow schedule cannot overwrite a later cancellation.
const pending = { daily: Promise.resolve(), rest: Promise.resolve() }
let lastDaily = ''
export function syncPush(channel: 'daily' | 'rest', events: PushEventTime[]) {
  const uid = auth?.currentUser?.uid
  if (!optedIn(uid)) return
  pending[channel] = pending[channel]
    .then(async () => {
      if (!optedIn(uid) || uid !== auth?.currentUser?.uid) return
      const registration = await navigator.serviceWorker.ready
      const subscription = await registration.pushManager.getSubscription()
      if (!subscription) {
        localStorage.removeItem(preference)
        return
      }
      const signature = JSON.stringify([subscription.endpoint, events])
      if (channel === 'daily' && signature === lastDaily) return
      await call(channel, subscription, events)
      if (channel === 'daily') lastDaily = signature
    })
    .catch(() => console.warn('Unable to update push reminders'))
  return pending[channel]
}
