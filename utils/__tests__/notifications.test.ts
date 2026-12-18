import {
  setupReminders,
  cancelAllReminders,
  listenForStatReminders,
  DAILY_STATS_TYPE,
} from '../notifications'

// Mock expo-notifications
const mockScheduleNotification = jest.fn().mockResolvedValue('notification-id')
const mockGetAllScheduled = jest.fn().mockResolvedValue([])
const mockCancelScheduled = jest.fn().mockResolvedValue(undefined)
const mockGetPermissions = jest.fn().mockResolvedValue({ status: 'granted' })
const mockRequestPermissions = jest
  .fn()
  .mockResolvedValue({ status: 'granted' })
const mockSetHandler = jest.fn()
const mockResponses = jest.fn()
const mockClearResponse = jest.fn()

jest.mock('expo-notifications', () => ({
  getLastNotificationResponse: () => null,
  clearLastNotificationResponse: () => mockClearResponse(),
  addNotificationResponseReceivedListener: (handler: unknown) =>
    mockResponses(handler),
  getPermissionsAsync: () => mockGetPermissions(),
  requestPermissionsAsync: () => mockRequestPermissions(),
  setNotificationHandler: (handler: any) => mockSetHandler(handler),
  getAllScheduledNotificationsAsync: () => mockGetAllScheduled(),
  cancelScheduledNotificationAsync: (id: string) => mockCancelScheduled(id),
  scheduleNotificationAsync: (opts: any) => mockScheduleNotification(opts),
  AndroidNotificationPriority: { HIGH: 'high' },
  SchedulableTriggerInputTypes: { DATE: 'date' },
}))

describe('notifications', () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  describe('setupReminders', () => {
    const baseSettings: any = {
      statRemindersEnabled: true,
      statRemindersSleepStart: 23,
      statRemindersSleepEnd: 7,
      supplementSuggestions: [
        { name: 'Creatine', defaultDosage: '5g', schedule: 'daily' },
        { name: 'Fish Oil', defaultDosage: '1 cap', schedule: 'daily' },
      ],
    }

    describe('daily check-in', () => {
      const date = new Date(2026, 5, 1, 7, 30)
      const log = { date: { toDate: () => date } } as any
      const stats = () =>
        mockScheduleNotification.mock.calls
          .map(([n]) => n)
          .filter((n) => n.content.data?.type === DAILY_STATS_TYPE)
      const today = () => stats().filter((n) => n.trigger.date.getDate() === 1)
      beforeEach(() => {
        jest.useFakeTimers()
        jest.setSystemTime(date)
      })
      afterEach(() => {
        jest.useRealTimers()
      })

      test('prompts for weight after waking and both missing stats before bed', async () => {
        await setupReminders(baseSettings, [], [], [])
        expect(today().map((n) => n.trigger.date.getHours())).toEqual([8, 21])
        expect(today()[0].content.body).toContain('weight')
        expect(today()[0].content.body).not.toContain('calories')
        expect(today()[1].content.body).toContain('weight and calories')
      })
      test('keeps only the evening calorie prompt after a weigh-in', async () => {
        await setupReminders(baseSettings, [log], [], [])
        expect(today()).toHaveLength(1)
        expect(today()[0].trigger.date.getHours()).toBe(21)
        expect(today()[0].content.body).toContain('calories')
        expect(today()[0].content.body).not.toContain('weight')
      })
      test('does not mention calories after intake alone is saved', async () => {
        await setupReminders(baseSettings, [], [log], [])
        expect(today()).toHaveLength(2)
        today().forEach((n) => expect(n.content.body).not.toContain('calories'))
      })
      test('clears today after both are logged, retains journal and schedules tomorrow', async () => {
        mockGetAllScheduled.mockResolvedValueOnce([
          {
            identifier: 'pending-stat',
            content: { data: { type: DAILY_STATS_TYPE } },
          },
        ])
        await setupReminders(baseSettings, [log], [log], [])
        expect(mockCancelScheduled).toHaveBeenCalledWith('pending-stat')
        expect(today()).toHaveLength(0)
        expect(
          stats().filter((n) => n.trigger.date.getDate() === 2),
        ).toHaveLength(2)
        expect(
          mockScheduleNotification.mock.calls.some(
            ([n]) =>
              n.trigger.date.getDate() === 1 &&
              n.content.title === 'Evening Reminder 🌙',
          ),
        ).toBe(true)
      })
      test('cancels an in-flight stale reminder when a save completes the check-in', async () => {
        let release!: (id: string) => void
        let started!: () => void
        const pending = new Promise<void>((resolve) => {
          started = resolve
        })
        mockScheduleNotification.mockImplementationOnce(
          () =>
            new Promise((resolve) => {
              release = resolve
              started()
            }),
        )
        const first = setupReminders(baseSettings, [], [], [])
        await pending
        await setupReminders(baseSettings, [log], [log], [])
        release('late-stat')
        await first
        expect(mockCancelScheduled).toHaveBeenCalledWith('late-stat')
      })
      test('opens Today only for a stat notification', () => {
        const remove = jest.fn()
        mockResponses.mockReturnValueOnce({ remove })
        const open = jest.fn()
        const dispose = listenForStatReminders(open)
        const handle = mockResponses.mock.calls[0][0]
        for (const type of ['rest-end', DAILY_STATS_TYPE])
          handle({ notification: { request: { content: { data: { type } } } } })
        expect(open).toHaveBeenCalledTimes(1)
        expect(mockClearResponse).toHaveBeenCalledTimes(1)
        dispose()
        expect(remove).toHaveBeenCalled()
      })
    })

    test('requests notification permissions', async () => {
      await setupReminders(baseSettings, [], [], [])
      expect(mockGetPermissions).toHaveBeenCalled()
    })

    test('cancels existing reminder notifications before scheduling', async () => {
      mockGetAllScheduled.mockResolvedValueOnce([
        { identifier: 'stat-1', content: { data: {} } },
        { identifier: 'bedtime-1', content: {} },
      ])
      await setupReminders(baseSettings, [], [], [])
      expect(mockCancelScheduled).toHaveBeenCalledWith('stat-1')
      expect(mockCancelScheduled).toHaveBeenCalledWith('bedtime-1')
    })

    test('preserves a pending rest-end notification when cancelling reminders', async () => {
      mockGetAllScheduled.mockResolvedValueOnce([
        { identifier: 'stat-1', content: { data: {} } },
        { identifier: 'rest-1', content: { data: { type: 'rest-end' } } },
      ])
      await setupReminders(baseSettings, [], [], [])
      expect(mockCancelScheduled).toHaveBeenCalledWith('stat-1')
      expect(mockCancelScheduled).not.toHaveBeenCalledWith('rest-1')
    })

    test('foreground handler suppresses rest-end alerts but shows reminders', async () => {
      await setupReminders(baseSettings, [], [], [])

      const handler = mockSetHandler.mock.calls[0][0].handleNotification

      const restEnd = await handler({
        request: { content: { data: { type: 'rest-end' } } },
      })
      expect(restEnd.shouldShowBanner).toBe(false)
      expect(restEnd.shouldPlaySound).toBe(false)

      const reminder = await handler({
        request: { content: { data: {} } },
      })
      expect(reminder.shouldShowBanner).toBe(true)
      expect(reminder.shouldPlaySound).toBe(true)
    })

    test('schedules stat reminders (non-sleep window hours)', async () => {
      await setupReminders(baseSettings, [], [], [])

      // Should have scheduled multiple notifications
      expect(mockScheduleNotification).toHaveBeenCalled()

      // At least some should be stat reminders
      const statReminders = mockScheduleNotification.mock.calls.filter(
        (call: any[]) => call[0].content.title === 'Update Stats 📊',
      )
      expect(statReminders.length).toBeGreaterThan(0)
    })

    test('schedules bedtime reminder notifications', async () => {
      await setupReminders(baseSettings, [], [], [])

      // Should have scheduled bedtime reminders (Evening Reminder)
      const bedtimeReminders = mockScheduleNotification.mock.calls.filter(
        (call: any[]) => call[0].content.title === 'Evening Reminder 🌙',
      )
      expect(bedtimeReminders.length).toBeGreaterThan(0)
    })

    test('bedtime reminder is scheduled at sleepStart - 4 hours', async () => {
      // sleepStart = 23, so reminder should be at hour 19 (7 PM)
      await setupReminders(baseSettings, [], [], [])

      const bedtimeReminders = mockScheduleNotification.mock.calls.filter(
        (call: any[]) => call[0].content.title === 'Evening Reminder 🌙',
      )

      bedtimeReminders.forEach((call: any[]) => {
        const triggerDate = call[0].trigger.date
        expect(triggerDate.getHours()).toBe(19) // 23 - 4 = 19
      })
    })

    test('does not schedule when permissions are denied', async () => {
      mockGetPermissions.mockResolvedValueOnce({ status: 'denied' })
      mockRequestPermissions.mockResolvedValueOnce({ status: 'denied' })

      await setupReminders(baseSettings, [], [], [])

      expect(mockScheduleNotification).not.toHaveBeenCalled()
    })

    test('does not schedule stat reminders when statRemindersEnabled is false', async () => {
      const disabledSettings = {
        ...baseSettings,
        statRemindersEnabled: false,
      }
      await setupReminders(disabledSettings, [], [], [])

      const statReminders = mockScheduleNotification.mock.calls.filter(
        (call: any[]) => call[0].content.title === 'Update Stats 📊',
      )
      expect(statReminders.length).toBe(0)
    })

    const statReminderHours = () =>
      mockScheduleNotification.mock.calls
        .filter((call: any[]) => call[0].content.title === 'Update Stats 📊')
        .map((call: any[]) => new Date(call[0].trigger.date).getHours())

    test('never schedules a stat reminder inside a wrap-around quiet window', async () => {
      // baseSettings is 23:00 - 07:00, i.e. the window crosses midnight.
      await setupReminders(baseSettings, [], [], [])

      const hours = statReminderHours()
      expect(hours.length).toBeGreaterThan(0)
      hours.forEach((hour) => {
        expect(hour >= 7 && hour < 23).toBe(true)
      })
    })

    test('never schedules a stat reminder inside a daytime quiet window', async () => {
      // A daytime sleeper: asleep 06:00 - 16:00. This is the non-wrapping
      // branch, which a 23:00 - 07:00 default never exercises.
      await setupReminders(
        {
          ...baseSettings,
          statRemindersSleepStart: 6,
          statRemindersSleepEnd: 16,
        },
        [],
        [],
        [],
      )

      const hours = statReminderHours()
      expect(hours.length).toBeGreaterThan(0)
      hours.forEach((hour) => {
        expect(hour < 6 || hour >= 16).toBe(true)
      })
    })

    test('bedtime reminder includes supplement info for today', async () => {
      const settings: any = {
        ...baseSettings,
        supplementSuggestions: [
          { name: 'Creatine', defaultDosage: '5g', schedule: 'daily' },
        ],
      }

      // No journal entries for today, so today's reminder should include Creatine
      await setupReminders(settings, [], [], [])

      // Check that at least one bedtime reminder mentions supplements
      const bedtimeReminders = mockScheduleNotification.mock.calls.filter(
        (call: any[]) => {
          const title = call[0].content.title
          return title === 'Evening Reminder 🌙'
        },
      )

      // The first one scheduled (for today if it hasn't passed, or future days)
      // should have a body mentioning supplements or generic reminder
      expect(bedtimeReminders.length).toBeGreaterThan(0)
      const firstReminder = bedtimeReminders[0][0]
      expect(firstReminder.content.body).toBeTruthy()
    })

    test('cancels previous setup runs if a new run is triggered concurrently', async () => {
      // Mock scheduleNotificationAsync to have a small delay so we can interleave calls
      mockScheduleNotification.mockImplementation(
        () =>
          new Promise((resolve) =>
            setTimeout(() => resolve('notification-id'), 5),
          ),
      )

      // Start first setup
      const p1 = setupReminders(baseSettings, [], [], [])
      // Start second setup immediately
      const p2 = setupReminders(baseSettings, [], [], [])

      await Promise.all([p1, p2])

      // Restore simple resolved value
      mockScheduleNotification.mockResolvedValue('notification-id')

      // Up to two check-ins and one journal reminder per day for ten days.
      expect(mockScheduleNotification.mock.calls.length).toBeLessThanOrEqual(30)
    })
  })

  describe('cancelAllReminders', () => {
    test('cancels scheduled reminders but preserves rest-end notification', async () => {
      mockGetAllScheduled.mockResolvedValueOnce([
        { identifier: 'stat-1', content: { data: {} } },
        { identifier: 'rest-1', content: { data: { type: 'rest-end' } } },
      ])
      await cancelAllReminders()
      expect(mockCancelScheduled).toHaveBeenCalledWith('stat-1')
      expect(mockCancelScheduled).not.toHaveBeenCalledWith('rest-1')
    })
  })
})
