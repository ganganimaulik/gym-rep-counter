import { Platform } from 'react-native'
import { optedIn, syncPush, type PushEventTime } from './webPush'
import { auth } from './firebase'
import * as Notifications from 'expo-notifications'
import { WeightLog, CalorieLog, JournalEntry } from '../declarations'
import { Settings } from '../hooks/useData'
import { buildBedtimeReminderBody, getLocalDateKey } from './supplementSchedule'
import { REST_END_NOTIFICATION_TYPE } from './restNotification'

export const DAILY_STATS_TYPE = 'daily-stats'
let activeRunId = 0

// A save can arrive while the native scheduler is still accepting a request.
// Cancel late results even when the newer run has already listed reminders.
async function scheduleReminder(
  request: Notifications.NotificationRequestInput,
  isAborted: () => boolean,
) {
  const id = await Notifications.scheduleNotificationAsync(request)
  if (isAborted()) await Notifications.cancelScheduledNotificationAsync(id)
}

export function listenForStatReminders(openToday: () => void) {
  const handle = (response: Notifications.NotificationResponse | null) => {
    if (
      response?.notification.request.content.data?.type === DAILY_STATS_TYPE
    ) {
      openToday()
      Notifications.clearLastNotificationResponse()
    }
  }
  const listener = Notifications.addNotificationResponseReceivedListener(handle)
  handle(Notifications.getLastNotificationResponse())
  return () => listener.remove()
}

/**
 * Cancel all scheduled reminder notifications while preserving a pending
 * rest-end alert (scheduled by the workout timer via restNotification.ts).
 * Stats and journal entries can be edited mid-rest.
 */
async function cancelReminderNotifications(runId: number) {
  const scheduled = await Notifications.getAllScheduledNotificationsAsync()
  if (runId !== activeRunId) return
  await Promise.all(
    scheduled
      .filter((n) => n.content.data?.type !== REST_END_NOTIFICATION_TYPE)
      .map((n) =>
        Notifications.cancelScheduledNotificationAsync(n.identifier).catch(
          () => {},
        ),
      ),
  )
}

export async function setupReminders(
  settings: Settings,
  weightLogs: WeightLog[],
  calorieLogs: CalorieLog[],
  journalEntries: JournalEntry[],
) {
  const runId = ++activeRunId
  const isAborted = () => runId !== activeRunId

  try {
    const web = Platform.OS === 'web'
    if (web && !optedIn(auth?.currentUser?.uid)) return
    const events: PushEventTime[] = []
    if (!web && !(await prepareNativeReminders(runId, isAborted))) return
    // Get the user's configured quiet window. This is always explicit:
    // auto-detection was removed because app-activity timestamps are far too
    // sparse to locate a sleep window, and a wrong guess inverts the window.
    const sleepStart = settings.statRemindersSleepStart ?? 23
    const sleepEnd = settings.statRemindersSleepEnd ?? 7

    const isInSleepWindow = (date: Date) => {
      const hour = date.getHours()
      if (sleepStart <= sleepEnd) {
        return hour >= sleepStart && hour < sleepEnd
      } else {
        // Wrap-around case (e.g. 23:00 to 07:00)
        return hour >= sleepStart || hour < sleepEnd
      }
    }

    // Use fixed local clock times so opening the app or logging workouts
    // cannot push a reminder back. Check each calendar day independently.
    if (settings.statRemindersEnabled ?? true) {
      const now = new Date()
      const weightDays = new Set(
        weightLogs.map((l) => getLocalDateKey(l.date.toDate())),
      )
      const calorieDays = new Set(
        calorieLogs.map((l) => getLocalDateKey(l.date.toDate())),
      )
      const wakingHours = (sleepStart - sleepEnd + 24) % 24 || 24
      const morning = (sleepEnd + Math.min(1, wakingHours - 1)) % 24
      const evening = (sleepStart - Math.min(2, wakingHours) + 24) % 24
      const hours = wakingHours <= 3 ? [evening] : [morning, evening]
      for (let day = 0; day < 10; day++) {
        for (const hour of hours) {
          if (isAborted()) return
          const date = new Date(now)
          date.setDate(now.getDate() + day)
          date.setHours(hour, 0, 0, 0)
          if (date <= now || isInSleepWindow(date)) continue
          const key = getLocalDateKey(date)
          const missing = []
          if (!weightDays.has(key)) missing.push('weight')
          if (hour === evening && !calorieDays.has(key))
            missing.push('calories')
          if (!missing.length) continue
          if (web) {
            events.push({ kind: 'stats', at: date.getTime() })
            continue
          }
          try {
            await scheduleReminder(
              {
                content: {
                  title: 'Update Stats 📊',
                  body: `Log your ${missing.join(' and ')} for today.`,
                  data: { type: DAILY_STATS_TYPE },
                  sound: true,
                  priority: Notifications.AndroidNotificationPriority.HIGH,
                },
                trigger: {
                  type: Notifications.SchedulableTriggerInputTypes.DATE,
                  date,
                },
              },
              isAborted,
            )
          } catch (err) {
            console.error('Error scheduling notification', err)
          }
        }
      }
    }

    if (isAborted()) return

    // Schedule bedtime supplement/journal reminders
    await scheduleBedtimeReminders(
      sleepStart,
      sleepEnd,
      settings.supplementSuggestions || [],
      journalEntries,
      isAborted,
      web ? events : undefined,
    )
    if (web && !isAborted()) await syncPush('daily', events)
  } catch (e) {
    console.error('Error in setupReminders:', e)
  }
}

/**
 * Schedule bedtime reminder notifications for the next 10 days.
 * Each notification fires 4 hours before the configured sleep start time
 * and includes untaken supplements and journal entry reminders.
 */
async function scheduleBedtimeReminders(
  sleepStartHour: number,
  /** Wake-up hour, which is also the journal-day rollover. Forwarded to
   * buildBedtimeReminderBody so the reminder describes the same journal day
   * the journal screen shows. */
  sleepEndHour: number,
  supplementSuggestions: NonNullable<Settings['supplementSuggestions']>,
  journalEntries: JournalEntry[],
  isAborted: () => boolean,
  events?: PushEventTime[],
): Promise<number> {
  // If no supplements have schedules set, we still remind about journal entries
  const reminderHour = (sleepStartHour - 4 + 24) % 24

  const now = new Date()
  let scheduledCount = 0
  const daysToSchedule = 10

  for (let dayOffset = 0; dayOffset < daysToSchedule; dayOffset++) {
    if (isAborted()) {
      return scheduledCount
    }
    const targetDate = new Date(now)
    targetDate.setDate(targetDate.getDate() + dayOffset)
    targetDate.setHours(reminderHour, 0, 0, 0)

    // Skip if this time has already passed
    if (targetDate.getTime() <= now.getTime()) {
      continue
    }

    // Build the notification content for this specific day
    const reminderContent = buildBedtimeReminderBody(
      supplementSuggestions,
      journalEntries,
      targetDate,
      sleepEndHour,
    )

    // For future days beyond today, we can't know what supplements will
    // be taken, so just schedule a generic reminder
    const content =
      dayOffset === 0 && reminderContent
        ? {
            title: reminderContent.title,
            body: reminderContent.body,
          }
        : {
            title: 'Evening Reminder 🌙',
            body: '💊 Check your supplements & 📓 make a journal entry before bed!',
          }

    // Skip today's reminder if nothing to remind about
    if (dayOffset === 0 && !reminderContent) {
      continue
    }

    if (events) {
      events.push({ kind: 'evening', at: targetDate.getTime() })
      continue
    }
    try {
      await scheduleReminder(
        {
          content: {
            ...content,
            sound: true,
            priority: Notifications.AndroidNotificationPriority.HIGH,
          },
          trigger: {
            type: Notifications.SchedulableTriggerInputTypes.DATE,
            date: targetDate,
          },
        },
        isAborted,
      )
      scheduledCount++
    } catch (err) {
      console.error('Error scheduling bedtime reminder', err)
    }
  }

  return scheduledCount
}

export async function cancelAllReminders() {
  await cancelReminderNotifications(++activeRunId)
}

async function prepareNativeReminders(runId: number, isAborted: () => boolean) {
  // 1. Check permissions
  const { status: existingStatus } = await Notifications.getPermissionsAsync()
  if (isAborted()) return false

  let finalStatus = existingStatus
  if (existingStatus !== 'granted') {
    const { status } = await Notifications.requestPermissionsAsync()
    if (isAborted()) return false
    finalStatus = status
  }
  if (finalStatus !== 'granted') {
    return false
  }

  // 2. Configure foreground handler. Rest-end alerts are silenced while the
  // app is foregrounded — the in-app timer and voice cue already cover it.
  Notifications.setNotificationHandler({
    handleNotification: async (notification) => {
      const isRestEnd =
        notification?.request?.content?.data?.type ===
        REST_END_NOTIFICATION_TYPE
      return {
        shouldShowAlert: !isRestEnd,
        shouldPlaySound: !isRestEnd,
        shouldSetBadge: false,
        shouldShowBanner: !isRestEnd,
        shouldShowList: !isRestEnd,
      }
    },
  })

  // 3. Cancel existing reminders (keeps any pending rest-end alert)
  await cancelReminderNotifications(runId)
  if (isAborted()) return false

  return true
}
