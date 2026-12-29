import type { JournalEntry } from '../../declarations'
import {
  setupReminders,
  cancelAllReminders,
  listenForTodayReminders,
  DAILY_STATS_TYPE,
  SUPPLEMENT_TYPE,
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

      test('schedules only selected stats, skips muted slots and respects custom minutes', async () => {
        await setupReminders(
          {
            ...baseSettings,
            notifications: {
              weight: false,
              slots: { evening: { minute: 1105 } },
            },
          },
          [],
          [],
          [],
        )
        expect(today()).toHaveLength(1)
        expect(today()[0].trigger.date).toEqual(new Date(2026, 5, 1, 18, 25))
        expect(today()[0].content.body).toBe('Log your calories for today.')
        mockScheduleNotification.mockClear()
        await setupReminders(
          {
            ...baseSettings,
            notifications: {
              calories: false,
              slots: { morning: { enabled: false } },
            },
          },
          [],
          [],
          [],
        )
        expect(today()).toHaveLength(1)
        expect(today()[0].content.body).toBe('Log your weight for today.')
        mockScheduleNotification.mockClear()
        await setupReminders(
          {
            ...baseSettings,
            notifications: { weight: false, calories: false },
          },
          [],
          [],
          [],
        )
        expect(stats()).toHaveLength(0)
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
      test('opens Today for stats and supplements, ignoring rest alerts', () => {
        const remove = jest.fn()
        mockResponses.mockReturnValueOnce({ remove })
        const open = jest.fn()
        const dispose = listenForTodayReminders(open)
        const handle = mockResponses.mock.calls[0][0]
        for (const type of ['rest-end', DAILY_STATS_TYPE, SUPPLEMENT_TYPE])
          handle({ notification: { request: { content: { data: { type } } } } })
        expect(open).toHaveBeenCalledTimes(2)
        expect(mockClearResponse).toHaveBeenCalledTimes(2)
        dispose()
        expect(remove).toHaveBeenCalled()
      })
    })

    test('master off clears pending alerts including rest without asking for permission', async () => {
      mockGetAllScheduled.mockResolvedValueOnce([
        { identifier: 'rest', content: { data: { type: 'rest-end' } } },
        {
          identifier: 'supplements',
          content: { data: { type: SUPPLEMENT_TYPE } },
        },
      ])
      await setupReminders(
        { ...baseSettings, notifications: { enabled: false } },
        [],
        [],
        [],
      )
      expect(mockRequestPermissions).not.toHaveBeenCalled()
      expect(mockCancelScheduled).toHaveBeenCalledTimes(2)
      expect(mockScheduleNotification).not.toHaveBeenCalled()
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

    describe('supplement reminders', () => {
      const entry = (date: Date, ...names: string[]): JournalEntry => ({
        id: 'entry',
        date: { toDate: () => date } as JournalEntry['date'],
        note: '',
        supplements: names.map((name) => ({ name, dosage: '1' })),
      })
      const reminders = () =>
        mockScheduleNotification.mock.calls
          .map(([request]) => request)
          .filter((n) => n.content.data?.type === SUPPLEMENT_TYPE)
      const today = () =>
        reminders().filter((n) => n.trigger.date.getDate() === 1)

      beforeEach(() => {
        jest.useFakeTimers()
        jest.setSystemTime(new Date(2026, 5, 1, 6))
      })
      afterEach(() => jest.useRealTimers())

      test.each([
        [true, true, 4, 1],
        [true, false, 4, 0],
        [false, true, 0, 1],
        [false, false, 0, 0],
      ] as const)(
        'supplements %s and journal %s are independent even at the same time',
        async (supplements, journal, expectedDoses, expectedJournal) => {
          await setupReminders(
            {
              ...baseSettings,
              statRemindersEnabled: false,
              notifications: { supplements, journal },
            },
            [],
            [],
            [],
          )
          const bodies = mockScheduleNotification.mock.calls
            .filter(([n]) => n.trigger.date.getDate() === 1)
            .map(([n]) => n.content.body)
          expect(
            bodies.filter((body) => body.includes('Creatine')),
          ).toHaveLength(expectedDoses)
          expect(
            bodies.filter((body) => body.includes('journal')),
          ).toHaveLength(expectedJournal)
          expect(bodies).toHaveLength(Math.max(expectedDoses, expectedJournal))
        },
      )

      test('deduplicates times, skips quiet and disabled slots and separates the journal', async () => {
        await setupReminders(
          {
            ...baseSettings,
            statRemindersEnabled: false,
            notifications: {
              slots: {
                dose1: { minute: 555 },
                dose2: { minute: 555 },
                dose3: { enabled: false },
                dose4: { minute: 23 * 60 },
                journal: { minute: 1120 },
              },
            },
          },
          [],
          [],
          [],
        )
        expect(mockScheduleNotification).toHaveBeenCalledTimes(20)
        expect(today()[0].trigger.date).toEqual(new Date(2026, 5, 1, 9, 15))
        expect(today()[0].content.body).not.toContain('journal')
        const second = mockScheduleNotification.mock.calls[1][0]
        expect(second.trigger.date).toEqual(new Date(2026, 5, 1, 18, 40))
        expect(second.content.body).not.toContain('Missing')
        expect(second.content.body).toContain('journal')
      })

      test('keeps the soonest 63 reminders on iOS when every type has its own time', async () => {
        await setupReminders(
          {
            ...baseSettings,
            notifications: { slots: { journal: { minute: 20 * 60 } } },
          },
          [],
          [],
          [],
        )
        expect(mockScheduleNotification).toHaveBeenCalledTimes(63)
        expect(mockScheduleNotification.mock.calls[62][0].trigger.date).toEqual(
          new Date(2026, 5, 9, 21),
        )
      })

      test('splits each important supplement from the regular group and journal at all four times', async () => {
        await setupReminders(
          {
            ...baseSettings,
            statRemindersEnabled: false,
            supplementSuggestions: [
              ...baseSettings.supplementSuggestions,
              { name: 'Zinc', schedule: 'daily', important: true },
              { name: 'Iron', schedule: 'twice_daily', important: true },
              { name: 'Optional', important: true },
            ],
          },
          [],
          [],
          [],
        )
        expect(today()).toHaveLength(12)
        for (const hour of [10, 13, 16, 19]) {
          const bodies = today()
            .filter((n) => n.trigger.date.getHours() === hour)
            .map((n) => n.content.body)
          expect(bodies).toEqual([
            'Zinc is still due today.',
            'Iron is still due today.',
            hour === 19
              ? expect.stringContaining('Creatine, Fish Oil\n📓')
              : '💊 Missing: Creatine, Fish Oil',
          ])
        }
      })

      test('important-only doses respect partial completion, quiet hours, disabled slots and opt-out', async () => {
        const settings = {
          ...baseSettings,
          statRemindersEnabled: false,
          notifications: {
            slots: { dose1: { minute: 180 }, dose3: { enabled: false } },
          },
          supplementSuggestions: [
            { name: 'Iron', schedule: 'twice_daily', important: true },
            { name: 'Zinc', schedule: 'daily', important: true },
          ],
        }
        const now = new Date(2026, 5, 1, 9)
        jest.setSystemTime(now)
        await setupReminders(settings, [], [], [])
        expect(today()).toHaveLength(4)
        const journal = mockScheduleNotification.mock.calls.filter(
          ([n]) =>
            n.trigger.date.getDate() === 1 && n.content.data.type === 'journal',
        )
        expect(journal).toHaveLength(1)
        expect(journal[0][0].content.body).not.toContain('Iron')
        mockScheduleNotification.mockClear()
        await setupReminders(settings, [], [], [entry(now, 'IRON', 'zinc')])
        expect(today().map((n) => n.trigger.date.getHours())).toEqual([13, 19])
        expect(
          today().every((n) => n.content.body === 'Iron is still due today.'),
        ).toBe(true)
        mockScheduleNotification.mockClear()
        await setupReminders(
          settings,
          [],
          [],
          [entry(now, 'Iron', 'Iron', 'Zinc')],
        )
        expect(today()).toHaveLength(0)
        mockScheduleNotification.mockClear()
        await setupReminders(
          { ...settings, notifications: { supplements: false } },
          [],
          [],
          [],
        )
        expect(reminders()).toHaveLength(0)
      })

      test('four grouped alerts per day, only the last includes the journal prompt', async () => {
        await setupReminders(baseSettings, [], [], [])
        expect(mockScheduleNotification).toHaveBeenCalledTimes(60)
        expect(reminders()).toHaveLength(40)
        expect(today().map((n) => n.trigger.date.getHours())).toEqual([
          10, 13, 16, 19,
        ])
        today().forEach((n, i) => {
          expect(n.content.body).toContain('Creatine, Fish Oil')
          expect(n.content.body.includes('journal')).toBe(i === 3)
        })
      })

      test('keeps only future slots and missing doses, cancels on completion and restores on removal', async () => {
        const now = new Date(2026, 5, 1, 13)
        jest.setSystemTime(now)
        const settings = {
          ...baseSettings,
          statRemindersEnabled: false,
          supplementSuggestions: [
            baseSettings.supplementSuggestions[0],
            { name: 'Fish Oil', defaultDosage: '1', schedule: 'twice_daily' },
          ],
        }
        const partial = entry(now, 'creatine', 'FISH OIL')
        await setupReminders(settings, [], [], [partial])
        expect(today().map((n) => n.trigger.date.getHours())).toEqual([16, 19])
        for (const n of today())
          expect(n.content.body).toBe('💊 Missing: Fish Oil')

        mockGetAllScheduled.mockResolvedValueOnce(
          today().map((n, i) => ({ ...n, identifier: 'pending-' + i })),
        )
        mockScheduleNotification.mockClear()
        await setupReminders(
          settings,
          [],
          [],
          [entry(now, 'Creatine', 'Fish Oil', 'Fish Oil')],
        )
        expect(mockCancelScheduled).toHaveBeenCalledWith('pending-0')
        expect(mockCancelScheduled).toHaveBeenCalledWith('pending-1')
        expect(today()).toHaveLength(0)
        expect(reminders()).toHaveLength(36)

        mockScheduleNotification.mockClear()
        await setupReminders(settings, [], [], [partial])
        expect(today()).toHaveLength(2)
      })

      test('queues the next long interval after a logged dose without extending daily alerts', async () => {
        const now = new Date(2026, 5, 1, 9)
        jest.setSystemTime(now)
        await setupReminders(
          {
            ...baseSettings,
            statRemindersEnabled: false,
            supplementSuggestions: [
              {
                name: 'Iron',
                schedule: 'interval',
                scheduleIntervalDays: 17,
                scheduleStartDate: '2026-06-01',
              },
              { name: 'Daily', schedule: 'daily' },
            ],
          },
          [],
          [],
          [entry(now, 'Iron')],
        )
        const future = reminders().filter((n) => n.trigger.date.getDate() > 10)
        expect(future).toHaveLength(4)
        expect(future[0].trigger.date).toEqual(new Date(2026, 5, 18, 10))
        for (const n of future) expect(n.content.body).toBe('💊 Missing: Iron')
      })

      test('checks each day against schedules, activation and yesterday’s intake', async () => {
        await setupReminders(
          {
            ...baseSettings,
            statRemindersEnabled: false,
            supplementSuggestions: [
              { name: 'Optional', schedule: 'none' },
              { name: 'Alternate', schedule: 'every_other_day' },
              { name: 'Tuesday', schedule: 'specific_days', scheduleDays: [2] },
              {
                name: 'New',
                schedule: 'daily',
                scheduleActivatedDate: '2026-06-03',
              },
            ],
          },
          [],
          [],
          [entry(new Date(2026, 5, 1, 1), 'alternate')],
        )
        expect(today()).toHaveLength(0)
        const first = mockScheduleNotification.mock.calls[0][0]
        expect(first.trigger.date).toEqual(new Date(2026, 5, 1, 19))
        expect(first.content.body).not.toContain('Missing')
        expect(reminders()[0].content.body).toBe(
          '💊 Missing: Alternate, Tuesday',
        )
        expect(reminders()[4].content.body).toBe('💊 Missing: Alternate, New')
      })

      test('after-midnight slots use the preceding journal day for a night worker', async () => {
        jest.setSystemTime(new Date(2026, 5, 2, 0, 15))
        await setupReminders(
          {
            ...baseSettings,
            statRemindersSleepStart: 6,
            statRemindersSleepEnd: 16,
          },
          [],
          [],
          [entry(new Date(2026, 5, 1, 18), 'Fish Oil')],
        )
        expect(reminders()[0].trigger.date).toEqual(new Date(2026, 5, 2, 2))
        expect(reminders()[0].content.body).toBe('💊 Missing: Creatine')
        expect(reminders()[1].content.body).toContain('Creatine, Fish Oil')
      })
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

      // Two check-ins and four supplement slots per day for ten days.
      expect(mockScheduleNotification.mock.calls.length).toBeLessThanOrEqual(60)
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
