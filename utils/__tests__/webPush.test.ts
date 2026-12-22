import { Platform } from 'react-native'
import { httpsCallable } from 'firebase/functions'
import { enablePush, disablePush, optedIn, syncPush } from '../webPush'
import {
  scheduleRestEndNotification,
  cancelRestEndNotification,
} from '../restNotification'
import { setupReminders } from '../notifications'

jest.mock('../firebase', () => ({
  auth: { currentUser: { uid: 'alice' }, app: {} },
}))
const originalOS = Platform.OS
const memory = new Map()
const call = jest.fn(async ({ action }) => ({
  data: action === 'key' ? 'AQID' : null,
}))
const requestPermission = jest.fn()
const subscription = {
  endpoint: 'https://web.push.apple.com/abc',
  toJSON: () => ({ endpoint: subscription.endpoint }),
  unsubscribe: jest.fn().mockResolvedValue(true),
}
const pushManager = {
  subscribe: jest.fn().mockResolvedValue(subscription),
  getSubscription: jest.fn().mockResolvedValue(subscription),
}
const registration = { pushManager }

beforeEach(() => {
  jest.clearAllMocks()
  memory.clear()
  Platform.OS = 'web'
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (key: string) => memory.get(key),
      setItem: (key: string, value: string) => memory.set(key, value),
      removeItem: (key: string) => memory.delete(key),
    },
  })
  Object.assign(navigator, {
    serviceWorker: {
      ready: Promise.resolve(registration),
      getRegistration: async () => registration,
    },
  })
  Object.assign(globalThis, {
    Notification: { requestPermission },
    dispatchEvent: jest.fn(),
  })
  ;(httpsCallable as jest.Mock).mockReturnValue(call)
  requestPermission.mockResolvedValue('granted')
})
afterEach(() => {
  Platform.OS = originalOS
})

test('denial never subscribes or sends a request', async () => {
  requestPermission.mockResolvedValue('denied')
  await expect(enablePush('alice')).rejects.toThrow()
  expect(pushManager.subscribe).not.toHaveBeenCalled()
  expect(call).not.toHaveBeenCalled()
})
test('opt-in schedules only times and types, rest cancellation and opt-out invalidate alerts', async () => {
  await enablePush('alice')
  expect(optedIn('alice')).toBe(true)
  expect(optedIn('bob')).toBe(false)
  expect(pushManager.subscribe).toHaveBeenCalledWith({
    userVisibleOnly: true,
    applicationServerKey: new Uint8Array([1, 2, 3]),
  })
  await setupReminders({ statRemindersEnabled: false } as any, [], [], [])
  const daily = call.mock.calls.find(([data]) => data.action === 'daily')![0]
  expect(daily.events.length).toBeGreaterThan(0)
  expect(daily.events.every((event: any) => event.kind === 'evening')).toBe(
    true,
  )
  await scheduleRestEndNotification({
    secondsFromNow: 60,
    exerciseName: 'Private',
    set: 1,
    totalSets: 4,
  })
  await cancelRestEndNotification()
  expect(call).toHaveBeenCalledWith(
    expect.objectContaining({
      action: 'rest',
      events: [{ kind: 'rest', at: expect.any(Number) }],
    }),
  )
  expect(call).toHaveBeenLastCalledWith(
    expect.objectContaining({ action: 'rest', events: [] }),
  )
  await disablePush()
  expect(subscription.unsubscribe).toHaveBeenCalled()
  expect(optedIn('alice')).toBe(false)
  await syncPush('rest', [])
  expect(call).toHaveBeenLastCalledWith(
    expect.objectContaining({ action: 'disable' }),
  )
})
