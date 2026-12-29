import type { Settings } from '../../hooks/useData'
import type { JournalEntry } from '../../declarations'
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
  toJSON: () => ({
    endpoint: subscription.endpoint,
    keys: { p256dh: 'device' },
  }),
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
  jest.useRealTimers()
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
  expect(daily.events.every((event: any) => event.kind === 'journal')).toBe(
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

test('web queues four private supplement prompts, then replaces today’s plan as doses are logged', async () => {
  const now = new Date(2026, 5, 1, 7)
  jest.useFakeTimers().setSystemTime(now)
  await enablePush('alice')
  const settings = {
    supplementSuggestions: [
      { name: 'Private', schedule: 'daily', defaultDosage: '1' },
    ],
  } as Settings
  const entry: JournalEntry = {
    id: 'note',
    note: 'Done',
    date: { toDate: () => now } as JournalEntry['date'],
    supplements: [],
  }
  const events = () => call.mock.calls[call.mock.calls.length - 1][0].events
  const today = () =>
    events().filter(
      (event: { at: number; kind: string }) =>
        new Date(event.at).getDate() === 1 && event.kind !== 'stats',
    )
  await setupReminders(settings, [], [], [])
  expect(events()).toHaveLength(60)
  expect(today()).toEqual(
    [10, 13, 16, 19].map((hour) => ({
      kind: hour === 19 ? 'evening' : 'supplement',
      at: new Date(2026, 5, 1, hour).getTime(),
    })),
  )
  await setupReminders(settings, [], [], [entry])
  expect(today()).toHaveLength(4)
  expect(
    today().every((event: { kind: string }) => event.kind === 'supplement'),
  ).toBe(true)
  entry.supplements = [{ name: 'Private', dosage: '1' }]
  await setupReminders(settings, [], [], [entry])
  expect(today()).toEqual([])
  expect(events()).toHaveLength(56)
  expect(JSON.stringify(call.mock.calls)).not.toContain('Private')
  await disablePush()
})

test('disabling categories replaces combined pushes, and pausing clears both channels', async () => {
  jest.useFakeTimers().setSystemTime(new Date(2026, 5, 1, 6))
  await enablePush('alice')
  const settings = {
    statRemindersEnabled: false,
    supplementSuggestions: [
      { name: 'A', defaultDosage: '1', schedule: 'daily' },
    ],
  } as Settings
  const daily = () =>
    call.mock.calls.filter(([d]) => d.action === 'daily').at(-1)?.[0].events
  await setupReminders(
    { ...settings, notifications: { journal: false } },
    [],
    [],
    [],
  )
  expect(daily()).toHaveLength(40)
  expect(
    daily().every((event: { kind: string }) => event.kind === 'supplement'),
  ).toBe(true)
  await setupReminders(
    { ...settings, notifications: { supplements: false } },
    [],
    [],
    [],
  )
  expect(daily()).toHaveLength(10)
  expect(
    daily().every((event: { kind: string }) => event.kind === 'journal'),
  ).toBe(true)
  await setupReminders(
    { ...settings, notifications: { enabled: false } },
    [],
    [],
    [],
  )
  expect(daily()).toEqual([])
  expect(call).toHaveBeenCalledWith(
    expect.objectContaining({ action: 'rest', events: [] }),
  )
  await disablePush()
})

test('updates individual names locally even if the server event times and types are unchanged', async () => {
  const now = new Date(2026, 5, 1, 7)
  jest.useFakeTimers().setSystemTime(now)
  const put = jest.fn().mockResolvedValue(undefined)
  const remove = jest.fn().mockResolvedValue(true)
  const original = Object.getOwnPropertyDescriptor(globalThis, 'caches')
  Object.defineProperty(globalThis, 'caches', {
    configurable: true,
    value: {
      open: async () => ({ put }),
      delete: remove,
    },
  })
  try {
    await enablePush('alice')
    const settings = {
      statRemindersEnabled: false,
      notifications: { journal: false },
      supplementSuggestions: ['First', 'Second', 'Third'].map(
        (name, index) => ({
          name,
          defaultDosage: '',
          important: index !== 2,
          schedule: 'daily',
        }),
      ),
    } as Settings
    const slot = new Date(2026, 5, 1, 10).getTime()
    const cached = async () => {
      const response = put.mock.calls.at(-1)?.[1]
      const { key, alerts } = await response.json()
      expect(key).toBe('device')
      return alerts[slot]
    }
    await setupReminders(settings, [], [], [])
    expect(await cached()).toEqual({
      names: ['First', 'Second'],
      grouped: true,
    })
    const logged: JournalEntry = {
      id: '1',
      note: '',
      date: { toDate: () => now } as JournalEntry['date'],
      supplements: [
        { name: 'First', dosage: '' },
        { name: 'Third', dosage: '' },
      ],
    }
    await setupReminders(settings, [], [], [logged])
    expect(await cached()).toEqual({ names: ['Second'], grouped: false })
    const daily = call.mock.calls.filter(([data]) => data.action === 'daily')
    expect(daily).toHaveLength(1)
    expect(daily[0][0].events).toHaveLength(40)
    expect(JSON.stringify(daily)).not.toMatch(/First|Second|Third/)
    await setupReminders(
      { ...settings, notifications: { enabled: false } },
      [],
      [],
      [],
    )
    expect(remove).toHaveBeenCalledWith('supplement-alerts-v1')
    await disablePush()
    expect(remove).toHaveBeenCalledTimes(2)
  } finally {
    if (original) Object.defineProperty(globalThis, 'caches', original)
    else Reflect.deleteProperty(globalThis, 'caches')
  }
})

test('web queues distant starts and long intervals without including private names', async () => {
  jest.useFakeTimers().setSystemTime(new Date(2026, 5, 1, 8))
  await enablePush('alice')
  const settings = {
    statRemindersEnabled: false,
    notifications: { journal: false },
    supplementSuggestions: [
      {
        name: 'Private A',
        defaultDosage: '',
        schedule: 'interval',
        scheduleStartDate: '2026-05-31',
        scheduleIntervalDays: 17,
      },
      {
        name: 'Private B',
        defaultDosage: '',
        schedule: 'interval',
        scheduleStartDate: '2026-08-15',
        scheduleIntervalDays: 3,
        important: true,
      },
    ],
  } as Settings
  await setupReminders(settings, [], [], [])
  const events = () => call.mock.calls.at(-1)?.[0].events
  expect(events()).toEqual(
    [new Date(2026, 5, 17), new Date(2026, 7, 15)].flatMap((date) =>
      [10, 13, 16, 19].map((hour) => ({
        kind: 'supplement',
        at: date.setHours(hour),
      })),
    ),
  )
  expect(JSON.stringify(call.mock.calls)).not.toContain('Private')
  await setupReminders({ ...settings, supplementSuggestions: [] }, [], [], [])
  expect(events()).toEqual([])
  await disablePush()
})
